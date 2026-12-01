/* Verificação da atualização, no processo principal (Etapa 21).

   Regra de docs/PRODUCT.md e docs/SECURITY.md: um instalador só é executado
   depois de duas verificações, nesta ordem:

   1. **Manifesto assinado.** Cada release publica `talentum-release-manifest.json`
      (versão, canal, versão mínima e, por arquivo, nome, tamanho e SHA-256) e
      `talentum-release-manifest.json.sig`, a assinatura Ed25519 de
      `talentum-release-manifest:v1\n` seguido dos bytes exatos do manifesto,
      feita com a chave de release do projeto. A assinatura é conferida antes de
      ler o conteúdo; depois, o manifesto precisa nomear a versão pedida, ser
      coerente com o canal, ser mais novo que a versão instalada (sem rebaixar) e
      aceitar a versão instalada como ponto de partida (`minimumVersion`).
   2. **Hash do arquivo.** O SHA-256 e o tamanho do instalador baixado precisam
      ser os do manifesto; quando o GitHub publica o digest do asset, ele também
      precisa bater.

   A chave pública ainda não existe (o mantenedor a gera com
   `pnpm release:keygen`, docs/BEST_PRACTICES.md, "Releases"). Enquanto
   `UPDATE_SIGNING_PUBLIC_KEY` for nula, a verificação recusa sempre: nada não
   assinado é executado.

   Módulo puro, sem Electron: os testes e scripts/release-manifest.mjs o usam. */

const { createHash, createPublicKey, timingSafeEqual, verify } = require('node:crypto');

/** Repositório oficial; o mesmo de src/server/updates.ts (conferido em teste). */
const OFFICIAL_REPOSITORY = 'luizfelipe-pacifico/talentum';

/** Chave pública Ed25519 em PEM das releases. Nula até a chave de release existir. */
const UPDATE_SIGNING_PUBLIC_KEY = null;

/** Hosts dos quais o processo principal aceita baixar: o GitHub e o CDN de assets dele. */
const DOWNLOAD_HOSTS = new Set(['github.com', 'api.github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);

const MANIFEST_SCHEMA = 'talentum-release-manifest/v1';
const MANIFEST_ASSET_NAME = 'talentum-release-manifest.json';
const MANIFEST_SIGNATURE_ASSET_NAME = `${MANIFEST_ASSET_NAME}.sig`;
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_MANIFEST_ASSETS = 32;
const CHANNELS = ['stable', 'beta'];

/* `1.2.3` (estável) ou `1.2.3-beta.4` (beta). Nenhuma outra pré-release, nenhum
   metadado de build: o canal sai da própria versão. */
const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-beta\.(0|[1-9]\d{0,3}))?$/;

function parseVersion(value) {
  const match = typeof value === 'string' ? VERSION.exec(value) : null;
  if (!match) return null;
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], beta: match[4] === undefined ? null : Number(match[4]) };
}

/** Precedência SemVer: `1.2.0-beta.1` < `1.2.0-beta.2` < `1.2.0` < `1.2.1`. `null` se alguma for inválida. */
function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return null;
  for (let index = 0; index < 3; index += 1) if (a.core[index] !== b.core[index]) return a.core[index] < b.core[index] ? -1 : 1;
  if (a.beta === b.beta) return 0;
  if (a.beta === null) return 1;
  if (b.beta === null) return -1;
  return a.beta < b.beta ? -1 : 1;
}

/** A versão pedida pela janela é válida e maior que a instalada? */
function isNewerVersion(candidate, installed) {
  return compareVersions(candidate, installed) === 1;
}

/** `beta` para `X.Y.Z-beta.N`, `stable` para `X.Y.Z`, `null` para o resto. */
function channelOfVersion(version) {
  const parsed = parseVersion(version);
  if (!parsed) return null;
  return parsed.beta === null ? 'stable' : 'beta';
}

/* Instalador de cada plataforma, igual ao `artifactName` de package.json e a
   `installerAssetName` de src/server/updates.ts. O Linux não instala por aqui. */
function installerAssetName(version, platform, arch) {
  if (platform === 'win32' && arch === 'x64') return `Talentum-${version}-Windows-x64.exe`;
  if (platform === 'darwin' && (arch === 'arm64' || arch === 'x64')) return `Talentum-${version}-macOS-${arch}.dmg`;
  return null;
}

function allowedDownloadUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && DOWNLOAD_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

/** Bytes assinados: prefixo de domínio e o texto exato do manifesto, sem reformatar. */
const manifestSigningPayload = (manifestText) => Buffer.concat([Buffer.from('talentum-release-manifest:v1\n', 'utf8'), Buffer.from(manifestText, 'utf8')]);

const HEX64 = /^[a-f0-9]{64}$/;
const ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;

function checksumMatches(actualHex, expectedHex) {
  if (typeof actualHex !== 'string' || typeof expectedHex !== 'string' || !HEX64.test(actualHex) || !HEX64.test(expectedHex)) return false;
  return timingSafeEqual(Buffer.from(actualHex, 'hex'), Buffer.from(expectedHex, 'hex'));
}

const exactKeys = (value, keys) =>
  value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

/**
 * Lê e valida o manifesto. Estrito: chave a mais, tipo errado ou valor fora do
 * formato invalida o manifesto inteiro.
 */
function parseManifest(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_MANIFEST_BYTES) return null;
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!exactKeys(value, ['schema', 'repository', 'version', 'channel', 'minimumVersion', 'assets'])) return null;
  if (value.schema !== MANIFEST_SCHEMA || value.repository !== OFFICIAL_REPOSITORY) return null;
  if (!parseVersion(value.version) || !parseVersion(value.minimumVersion) || !CHANNELS.includes(value.channel)) return null;
  if (compareVersions(value.minimumVersion, value.version) !== -1) return null;
  if (!Array.isArray(value.assets) || value.assets.length === 0 || value.assets.length > MAX_MANIFEST_ASSETS) return null;
  const names = new Set();
  for (const asset of value.assets) {
    if (!exactKeys(asset, ['name', 'size', 'sha256'])) return null;
    if (typeof asset.name !== 'string' || !ASSET_NAME.test(asset.name) || names.has(asset.name)) return null;
    if (!Number.isSafeInteger(asset.size) || asset.size <= 0) return null;
    if (typeof asset.sha256 !== 'string' || !HEX64.test(asset.sha256)) return null;
    names.add(asset.name);
  }
  return value;
}

/**
 * Confere o manifesto antes de baixar o instalador.
 *
 * Devolve `{ ok: true, manifest, asset }`, onde `asset` é a entrada do arquivo
 * desta plataforma, ou `{ ok: false, reason }`. A assinatura vem antes de
 * qualquer leitura do conteúdo.
 */
function verifyManifest({ manifestText, signatureBase64, requestedVersion, installedVersion, fileName, publicKeyPem = UPDATE_SIGNING_PUBLIC_KEY }) {
  if (!publicKeyPem) return { ok: false, reason: 'SIGNING_KEY_MISSING' };
  if (typeof manifestText !== 'string' || manifestText.length === 0) return { ok: false, reason: 'MANIFEST_MISSING' };
  if (typeof signatureBase64 !== 'string' || !/^\s*[A-Za-z0-9+/]{86}==\s*$/.test(signatureBase64)) return { ok: false, reason: 'SIGNATURE_MISSING' };
  let key;
  try {
    key = createPublicKey(publicKeyPem);
  } catch {
    return { ok: false, reason: 'SIGNING_KEY_INVALID' };
  }
  if (key.asymmetricKeyType !== 'ed25519') return { ok: false, reason: 'SIGNING_KEY_INVALID' };
  let valid = false;
  try {
    valid = verify(null, manifestSigningPayload(manifestText), key, Buffer.from(signatureBase64.trim(), 'base64'));
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, reason: 'SIGNATURE_INVALID' };

  const manifest = parseManifest(manifestText);
  if (!manifest) return { ok: false, reason: 'MANIFEST_INVALID' };
  if (manifest.version !== requestedVersion) return { ok: false, reason: 'MANIFEST_VERSION_MISMATCH' };
  if (channelOfVersion(manifest.version) !== manifest.channel) return { ok: false, reason: 'MANIFEST_CHANNEL_MISMATCH' };
  if (!isNewerVersion(manifest.version, installedVersion)) return { ok: false, reason: 'DOWNGRADE_REFUSED' };
  if (compareVersions(installedVersion, manifest.minimumVersion) === -1)
    return { ok: false, reason: 'MINIMUM_VERSION', minimumVersion: manifest.minimumVersion };
  const asset = manifest.assets.find((candidate) => candidate.name === fileName);
  if (!asset) return { ok: false, reason: 'ASSET_NOT_IN_MANIFEST' };
  return { ok: true, manifest, asset };
}

/**
 * Decide se o instalador baixado pode ser executado: tamanho e SHA-256 iguais
 * aos do manifesto já verificado e, quando o GitHub publica um digest, iguais
 * a ele também. Qualquer divergência devolve o motivo e quem chama apaga o
 * arquivo sem executá-lo.
 */
function verifyInstaller({ asset, actualSha256, actualSize, githubSha256 = null }) {
  if (!asset || !HEX64.test(asset.sha256 ?? '')) return { ok: false, reason: 'CHECKSUM_MISSING' };
  if (actualSize !== asset.size) return { ok: false, reason: 'SIZE_MISMATCH' };
  if (!checksumMatches(actualSha256, asset.sha256)) return { ok: false, reason: 'CHECKSUM_MISMATCH' };
  if (githubSha256 !== null && !checksumMatches(actualSha256, githubSha256)) return { ok: false, reason: 'CHECKSUM_MISMATCH' };
  return { ok: true };
}

function sha256Stream() {
  return createHash('sha256');
}

module.exports = {
  CHANNELS,
  MANIFEST_ASSET_NAME,
  MANIFEST_SCHEMA,
  MANIFEST_SIGNATURE_ASSET_NAME,
  MAX_MANIFEST_BYTES,
  OFFICIAL_REPOSITORY,
  UPDATE_SIGNING_PUBLIC_KEY,
  allowedDownloadUrl,
  channelOfVersion,
  checksumMatches,
  compareVersions,
  installerAssetName,
  isNewerVersion,
  manifestSigningPayload,
  parseManifest,
  parseVersion,
  sha256Stream,
  verifyInstaller,
  verifyManifest,
};
