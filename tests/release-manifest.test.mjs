import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateReleaseKey, isInside } from '../scripts/release-keygen.mjs';
import { buildManifest, signManifest, verifyManifestSignature } from '../scripts/release-manifest.mjs';
import { checkAssets, expectedInstallers, releaseInfo } from '../scripts/release-version.mjs';
import { compareReleaseVersions, latestRelease, OFFICIAL_REPOSITORY, parseReleaseVersion } from '../src/server/updates.ts';

/* Etapa 21: manifesto de release assinado, canais estável e beta e os scripts
   do mantenedor (docs/BEST_PRACTICES.md, "Releases"). Toda chave aqui é
   descartável, gerada no próprio teste; nada toca a rede. */

const require = createRequire(import.meta.url);
const verify = require('../electron/update-verify.cjs');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const WINDOWS = 'Talentum-0.2.0-Windows-x64.exe';
const installer = Buffer.from('instalador sintético 0.2.0');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

function releaseKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { publicPem: publicKey.export({ type: 'spki', format: 'pem' }), privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

function signedRelease({ version = '0.2.0', minimumVersion = '0.0.0', files = [{ name: WINDOWS, bytes: installer }], key = releaseKey() } = {}) {
  const manifestText = buildManifest({ files, version, minimumVersion });
  return { key, manifestText, signature: signManifest(manifestText, key.privatePem) };
}

const check = (release, overrides = {}) =>
  verify.verifyManifest({
    manifestText: release.manifestText,
    signatureBase64: release.signature,
    requestedVersion: '0.2.0',
    installedVersion: '0.1.0',
    fileName: WINDOWS,
    publicKeyPem: release.key.publicPem,
    ...overrides,
  });

test('manifesto assinado e instalador íntegro: aprovado nas duas etapas', () => {
  const release = signedRelease();
  const checked = check(release);
  assert.equal(checked.ok, true);
  assert.deepEqual(checked.asset, { name: WINDOWS, size: installer.length, sha256: sha(installer) });
  assert.equal(checked.manifest.repository, OFFICIAL_REPOSITORY);
  assert.deepEqual(verify.verifyInstaller({ asset: checked.asset, actualSha256: sha(installer), actualSize: installer.length }), { ok: true });
  assert.equal(verifyManifestSignature(release.manifestText, release.signature, release.key.publicPem), true);
});

test('manifesto adulterado depois de assinado: recusado antes de ler o conteúdo', () => {
  const release = signedRelease();
  // Troca o hash do instalador pelo de um arquivo do atacante, mantendo o JSON válido.
  const tampered = release.manifestText.replace(sha(installer), sha(Buffer.from('malicioso')));
  assert.notEqual(tampered, release.manifestText);
  assert.deepEqual(check({ ...release, manifestText: tampered }), { ok: false, reason: 'SIGNATURE_INVALID' });
  // Mesmo só reformatar o JSON invalida: assina-se o texto exato.
  assert.deepEqual(check({ ...release, manifestText: JSON.stringify(JSON.parse(release.manifestText)) }), { ok: false, reason: 'SIGNATURE_INVALID' });
  assert.deepEqual(check({ ...release, manifestText: '' }), { ok: false, reason: 'MANIFEST_MISSING' });
});

test('instalador adulterado: tamanho ou SHA-256 diferente do manifesto é recusado', () => {
  const checked = check(signedRelease());
  const evil = Buffer.from('instalador sintético 0.2.1');
  assert.deepEqual(verify.verifyInstaller({ asset: checked.asset, actualSha256: sha(evil), actualSize: evil.length }), { ok: false, reason: 'CHECKSUM_MISMATCH' });
  assert.deepEqual(verify.verifyInstaller({ asset: checked.asset, actualSha256: sha(installer), actualSize: installer.length + 1 }), { ok: false, reason: 'SIZE_MISMATCH' });
  assert.deepEqual(verify.verifyInstaller({ asset: checked.asset, actualSha256: 'X'.repeat(64), actualSize: installer.length }), { ok: false, reason: 'CHECKSUM_MISMATCH' });
});

test('assinatura de outra chave, chave que não é Ed25519 ou assinatura malformada: recusado', () => {
  const release = signedRelease();
  const other = releaseKey();
  assert.deepEqual(check(release, { publicKeyPem: other.publicPem }), { ok: false, reason: 'SIGNATURE_INVALID' });
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' });
  assert.deepEqual(check(release, { publicKeyPem: rsa }), { ok: false, reason: 'SIGNING_KEY_INVALID' });
  assert.deepEqual(check(release, { publicKeyPem: 'não é PEM' }), { ok: false, reason: 'SIGNING_KEY_INVALID' });
  for (const signature of [null, '', 'abc', `${'A'.repeat(86)}=`, `${'A'.repeat(200)}==`])
    assert.deepEqual(check({ ...release, signature }), { ok: false, reason: 'SIGNATURE_MISSING' }, String(signature));
  assert.equal(verifyManifestSignature(release.manifestText, release.signature, other.publicPem), false);
});

test('sem rebaixar: versão igual ou menor que a instalada é recusada, mesmo assinada', () => {
  const release = signedRelease();
  assert.deepEqual(check(release, { installedVersion: '0.2.0' }), { ok: false, reason: 'DOWNGRADE_REFUSED' });
  assert.deepEqual(check(release, { installedVersion: '0.3.0' }), { ok: false, reason: 'DOWNGRADE_REFUSED' });
  // Manifesto antigo e válido reaproveitado para outra versão pedida: recusado.
  assert.deepEqual(check(release, { requestedVersion: '0.4.0' }), { ok: false, reason: 'MANIFEST_VERSION_MISMATCH' });
  // A beta de uma versão é anterior à estável da mesma versão.
  const beta = signedRelease({ version: '0.2.0-beta.3', files: [{ name: 'Talentum-0.2.0-beta.3-Windows-x64.exe', bytes: installer }] });
  assert.deepEqual(check(beta, { requestedVersion: '0.2.0-beta.3', installedVersion: '0.2.0', fileName: 'Talentum-0.2.0-beta.3-Windows-x64.exe' }), { ok: false, reason: 'DOWNGRADE_REFUSED' });
  assert.equal(check(beta, { requestedVersion: '0.2.0-beta.3', installedVersion: '0.2.0-beta.2', fileName: 'Talentum-0.2.0-beta.3-Windows-x64.exe' }).ok, true);
});

test('versão mínima: instalação antiga demais precisa passar por uma versão intermediária', () => {
  const release = signedRelease({ minimumVersion: '0.1.5' });
  assert.deepEqual(check(release, { installedVersion: '0.1.4' }), { ok: false, reason: 'MINIMUM_VERSION', minimumVersion: '0.1.5' });
  assert.equal(check(release, { installedVersion: '0.1.5' }).ok, true);
  assert.throws(() => buildManifest({ files: [{ name: WINDOWS, bytes: installer }], version: '0.2.0', minimumVersion: '0.2.0' }), /versão mínima/);
});

test('canal: a versão diz o canal, e um manifesto incoerente é recusado mesmo assinado', () => {
  assert.equal(verify.channelOfVersion('1.2.3'), 'stable');
  assert.equal(verify.channelOfVersion('1.2.3-beta.4'), 'beta');
  for (const invalid of ['1.2.3-rc.1', '1.2.3-beta', '1.2.3-beta.01', 'v1.2.3', '1.2', '1.2.3+build']) assert.equal(verify.channelOfVersion(invalid), null, invalid);
  const key = releaseKey();
  const lying = `${JSON.stringify({ schema: verify.MANIFEST_SCHEMA, repository: OFFICIAL_REPOSITORY, version: '0.2.0', channel: 'beta', minimumVersion: '0.0.0', assets: [{ name: WINDOWS, size: installer.length, sha256: sha(installer) }] })}\n`;
  const release = { key, manifestText: lying, signature: signManifest(lying, key.privatePem) };
  assert.deepEqual(check(release), { ok: false, reason: 'MANIFEST_CHANNEL_MISMATCH' });
});

test('manifesto estrito: campo a mais, outro repositório, arquivo fora da lista ou formato errado', () => {
  const key = releaseKey();
  const base = { schema: verify.MANIFEST_SCHEMA, repository: OFFICIAL_REPOSITORY, version: '0.2.0', channel: 'stable', minimumVersion: '0.0.0', assets: [{ name: WINDOWS, size: 10, sha256: 'a'.repeat(64) }] };
  const signed = (value) => {
    const manifestText = JSON.stringify(value);
    return { key, manifestText, signature: signRaw(manifestText, key.privatePem) };
  };
  for (const [label, value] of [
    ['campo a mais', { ...base, url: 'https://evil.example/x.exe' }],
    ['outro repositório', { ...base, repository: 'outra-pessoa/talentum' }],
    ['esquema desconhecido', { ...base, schema: 'talentum-release-manifest/v2' }],
    ['hash em maiúsculas', { ...base, assets: [{ name: WINDOWS, size: 10, sha256: 'A'.repeat(64) }] }],
    ['tamanho zero', { ...base, assets: [{ name: WINDOWS, size: 0, sha256: 'a'.repeat(64) }] }],
    ['nome com barra', { ...base, assets: [{ name: '../Talentum.exe', size: 10, sha256: 'a'.repeat(64) }] }],
    ['nome repetido', { ...base, assets: [base.assets[0], base.assets[0]] }],
    ['sem arquivos', { ...base, assets: [] }],
  ])
    assert.deepEqual(check(signed(value)), { ok: false, reason: 'MANIFEST_INVALID' }, label);
  assert.deepEqual(check(signed(base), { fileName: 'Talentum-0.2.0-macOS-arm64.dmg' }), { ok: false, reason: 'ASSET_NOT_IN_MANIFEST' });
  assert.throws(() => signManifest('{"schema":"outro"}', key.privatePem), /inválido/);
});

// Assina qualquer texto, mesmo inválido, para testar o leitor (o script se recusa a isso).
function signRaw(text, privatePem) {
  return sign(null, verify.manifestSigningPayload(text), createPrivateKey(privatePem)).toString('base64');
}

test('precedência SemVer com beta, igual no backend e no processo principal', () => {
  const ordered = ['0.9.9', '1.0.0-beta.0', '1.0.0-beta.2', '1.0.0-beta.10', '1.0.0', '1.0.1-beta.1', '1.0.1', '1.10.0'];
  for (let i = 0; i < ordered.length; i += 1)
    for (let j = 0; j < ordered.length; j += 1) {
      const expected = Math.sign(i - j);
      assert.equal(verify.compareVersions(ordered[i], ordered[j]), expected, `${ordered[i]} vs ${ordered[j]}`);
      assert.equal(compareReleaseVersions(parseReleaseVersion(ordered[i]), parseReleaseVersion(ordered[j])), expected, `ts ${ordered[i]} vs ${ordered[j]}`);
    }
  assert.equal(parseReleaseVersion('v1.0.0-beta.1')?.beta, 1);
  assert.equal(parseReleaseVersion('1.0.0-rc.1'), null);
});

test('filtro de canal: estável ignora beta; beta vê as duas; tag e marcação precisam concordar', () => {
  const base = `https://github.com/${OFFICIAL_REPOSITORY}`;
  const release = (tag, prerelease, draft = false) => ({ tag_name: tag, body: `Notas ${tag}`, draft, prerelease, html_url: `${base}/releases/tag/${tag}`, assets: [] });
  const list = [
    release('v0.2.0', false),
    release('v0.3.0-beta.1', true),
    release('v0.3.0-beta.2', true),
    release('v0.4.0-beta.1', true, true), // rascunho: nunca
    release('v0.5.0', true), // estável marcada como pré-release: ignorada
    release('v0.6.0-beta.1', false), // beta marcada como estável: ignorada
  ];
  assert.equal(latestRelease(list, '0.1.0', undefined, 'stable')?.version, '0.2.0');
  const beta = latestRelease(list, '0.1.0', undefined, 'beta');
  assert.equal(beta?.version, '0.3.0-beta.2');
  assert.equal(beta?.channel, 'beta');
  assert.equal(latestRelease(list, '0.3.0-beta.2', undefined, 'beta'), null, 'nada maior que a beta instalada');
  // Quem saiu do canal beta numa beta só recebe a próxima estável maior.
  assert.equal(latestRelease([...list, release('v0.3.0', false)], '0.3.0-beta.2', undefined, 'stable')?.version, '0.3.0');
  assert.equal(latestRelease(list, '0.3.0-beta.2', undefined, 'stable'), null);
});

test('scripts: criar, assinar e conferir pela linha de comando, sem imprimir a chave privada', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'talentum-release-'));
  const keyDirectory = mkdtempSync(path.join(tmpdir(), 'talentum-key-'));
  try {
    writeFileSync(path.join(directory, WINDOWS), installer);
    writeFileSync(path.join(directory, 'Talentum-0.2.0-sbom.cdx.json'), '{}');
    const key = releaseKey();
    writeFileSync(path.join(keyDirectory, 'release.pub.pem'), key.publicPem);
    const run = (args, env = {}) => spawnSync(process.execPath, [path.join(root, 'scripts/release-manifest.mjs'), ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });

    assert.equal(run(['create', '--dir', directory, '--version', '0.2.0', '--minimum', '0.1.0']).status, 0);
    const manifestPath = path.join(directory, verify.MANIFEST_ASSET_NAME);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    assert.deepEqual(manifest.assets.map((asset) => asset.name), ['Talentum-0.2.0-sbom.cdx.json', WINDOWS]);
    assert.equal(manifest.channel, 'stable');

    const signed = run(['sign', '--manifest', manifestPath, '--key-env', 'TEST_RELEASE_KEY'], { TEST_RELEASE_KEY: key.privatePem });
    assert.equal(signed.status, 0, signed.stderr);
    assert.doesNotMatch(signed.stdout + signed.stderr, /PRIVATE KEY|MC4CAQAw/, 'a chave nunca aparece na saída');
    const verified = run(['verify', '--manifest', manifestPath, '--public-key', path.join(keyDirectory, 'release.pub.pem')]);
    assert.equal(verified.status, 0, verified.stdout);

    // Criar de novo não lista o manifesto nem a assinatura como arquivos da release.
    assert.equal(run(['create', '--dir', directory, '--version', '0.2.0']).status, 0);
    assert.equal(JSON.parse(readFileSync(manifestPath, 'utf8')).assets.length, 2);

    const empty = run(['sign', '--manifest', manifestPath, '--key-env', 'AUSENTE']);
    assert.equal(empty.status, 1);
    assert.equal(run(['create', '--dir', directory, '--version', '0.2']).status, 1, 'versão inválida');
  } finally {
    rmSync(directory, { recursive: true, force: true });
    rmSync(keyDirectory, { recursive: true, force: true });
  }
});

test('gerar a chave: privada só fora do repositório, modo 0600, sem sobrescrever', () => {
  assert.equal(isInside(root, path.join(root, 'temp', 'release.key')), true);
  assert.equal(isInside(root, root), true);
  assert.equal(isInside(root, path.join(root, '..', 'fora.key')), false);
  assert.throws(() => generateReleaseKey(path.join(root, 'temp', 'release.key')), /fora dele/);
  assert.throws(() => generateReleaseKey(''), /--out/);

  const directory = mkdtempSync(path.join(tmpdir(), 'talentum-keygen-'));
  try {
    const target = path.join(directory, 'release.key');
    const { publicKeyPem } = generateReleaseKey(target);
    assert.match(publicKeyPem, /^-----BEGIN PUBLIC KEY-----/);
    assert.doesNotMatch(publicKeyPem, /PRIVATE/);
    if (process.platform !== 'win32') assert.equal(statSync(target).mode & 0o777, 0o600);
    // A chave gerada assina um manifesto que a pública confere.
    const manifestText = buildManifest({ files: [{ name: WINDOWS, bytes: installer }], version: '0.2.0' });
    const signature = signManifest(manifestText, readFileSync(target, 'utf8'));
    assert.equal(verifyManifestSignature(manifestText, signature, publicKeyPem), true);
    assert.throws(() => generateReleaseKey(target), /EEXIST/);

    const cli = spawnSync(process.execPath, [path.join(root, 'scripts/release-keygen.mjs'), '--out', path.join(directory, 'outra.key')], { encoding: 'utf8' });
    assert.equal(cli.status, 0);
    assert.match(cli.stdout, /BEGIN PUBLIC KEY/);
    assert.doesNotMatch(cli.stdout + cli.stderr, /PRIVATE KEY/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('versão da release: tag igual à de package.json e os sete instaladores que o app procura', () => {
  assert.deepEqual(releaseInfo({ version: '0.2.0', refType: 'tag', refName: 'v0.2.0' }), { version: '0.2.0', channel: 'stable' });
  assert.deepEqual(releaseInfo({ version: '0.3.0-beta.1', refType: 'branch', refName: 'main' }), { version: '0.3.0-beta.1', channel: 'beta' });
  assert.throws(() => releaseInfo({ version: '0.2.0', refType: 'tag', refName: 'v0.2.1' }), /não corresponde/);
  assert.throws(() => releaseInfo({ version: '0.2.0-rc.1', refType: 'branch', refName: 'main' }), /X\.Y\.Z/);
  const names = expectedInstallers('0.2.0');
  assert.equal(names.length, 7);
  for (const [platform, arch] of [['win32', 'x64'], ['darwin', 'arm64'], ['darwin', 'x64']]) assert.ok(names.includes(verify.installerAssetName('0.2.0', platform, arch)), `${platform}/${arch}`);
  assert.deepEqual(checkAssets(names, '0.2.0'), { missing: [], unexpected: [] });
  assert.deepEqual(checkAssets([...names.slice(1), 'Talentum-0.1.0-Windows-x64.exe'], '0.2.0'), { missing: [names[0]], unexpected: ['Talentum-0.1.0-Windows-x64.exe'] });
});
