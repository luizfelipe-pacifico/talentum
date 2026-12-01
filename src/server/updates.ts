/* Aviso de nova versão e canais de release (docs/PRODUCT.md, "New-version
   notice and application update"; Etapa 21).

   O backend local consulta a API pública de releases do repositório oficial,
   fixo em código; o renderer nunca fala com o GitHub e nunca escolhe URL. Nunca
   conta rascunho (`draft`). No canal estável só conta release estável (tag
   `X.Y.Z`, sem `prerelease`); no canal beta contam também as pré-releases com
   tag `X.Y.Z-beta.N`. Em qualquer canal, a versão precisa ser maior que a em
   execução, pela precedência SemVer.

   Defesas, todas aqui:

   - tempo-limite na consulta e teto no tamanho da resposta;
   - validação estrita do JSON (zod) e de cada URL devolvida, que precisa
     apontar para o próprio repositório oficial no github.com;
   - tag e marcação `prerelease` coerentes: uma beta marcada como estável, ou o
     contrário, é ignorada;
   - notas sanitizadas: sem HTML, sem link, sem caractere de controle, curtas;
   - cache por canal: resultado válido por 6 horas e falha por 30 minutos,
     dentro do limite da API pública; sem rede, a resposta é "indisponível";
   - a consulta é anônima: nenhum dado da pessoa, nenhum identificador.

   O manifesto assinado não é lido aqui: só o processo principal do Electron o
   confere, antes de instalar (electron/update-verify.cjs). O aviso é só um
   aviso; quem decide executar é a verificação.

   O `fetch` é injetado: os testes nunca tocam a rede. Puro o bastante para o
   teste do Node importar direto. */

import { z } from 'zod';

/** Repositório oficial. Fixo na compilação; não vem da interface nem do ambiente. */
export const OFFICIAL_REPOSITORY = 'luizfelipe-pacifico/talentum';
export const RELEASES_API = `https://api.github.com/repos/${OFFICIAL_REPOSITORY}/releases?per_page=20`;
/** Lista pública das versões, para voltar a uma versão anterior. */
export const RELEASES_PAGE = `https://github.com/${OFFICIAL_REPOSITORY}/releases`;

export const CHECK_TIMEOUT_MS = 5_000;
export const MAX_RESPONSE_BYTES = 1_000_000;
export const SUCCESS_TTL_MS = 6 * 60 * 60 * 1000;
export const FAILURE_TTL_MS = 30 * 60 * 1000;
export const POSTPONE_MS = 24 * 60 * 60 * 1000;
export const MAX_NOTES_CHARS = 600;

export const UPDATE_CHANNELS = ['stable', 'beta'] as const;
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];

/**
 * Nome do instalador desta plataforma, igual ao `artifactName` de package.json:
 * `.exe` (NSIS) no Windows x64, `.dmg` no macOS (arm64 ou x64) e `.AppImage` (`x86_64`) no
 * Linux x64. `null` para combinação que o projeto não publica. O mesmo cálculo
 * existe em electron/update-verify.cjs (conferido em teste).
 */
export function installerAssetName(version: string, platform: string, arch: string): string | null {
  if (platform === 'win32' && arch === 'x64') return `Talentum-${version}-Windows-x64.exe`;
  if (platform === 'darwin' && (arch === 'arm64' || arch === 'x64')) return `Talentum-${version}-macOS-${arch}.dmg`;
  if (platform === 'linux' && arch === 'x64') return `Talentum-${version}-Linux-x86_64.AppImage`;
  return null;
}

export type Semver = readonly [number, number, number];

/** `1.2.3` ou `v1.2.3`, exatamente. Pré-release e metadados de build não contam. */
export function parseSemver(value: string): Semver | null {
  const match = /^v?(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.exec(value.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

export function compareSemver(left: Semver, right: Semver): number {
  for (let index = 0; index < 3; index += 1) if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1;
  return 0;
}

/** Versão de release: estável `1.2.3` ou beta `1.2.3-beta.4`, com `v` opcional. Igual a electron/update-verify.cjs. */
export type ReleaseVersion = { core: Semver; beta: number | null };

export function parseReleaseVersion(value: string): ReleaseVersion | null {
  const match = /^v?(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-beta\.(0|[1-9]\d{0,3}))?$/.exec(value.trim());
  if (!match) return null;
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], beta: match[4] === undefined ? null : Number(match[4]) };
}

/** Precedência SemVer: `1.2.0-beta.1` < `1.2.0-beta.2` < `1.2.0` < `1.2.1`. */
export function compareReleaseVersions(left: ReleaseVersion, right: ReleaseVersion): number {
  const core = compareSemver(left.core, right.core);
  if (core !== 0) return core;
  if (left.beta === right.beta) return 0;
  if (left.beta === null) return 1;
  if (right.beta === null) return -1;
  return left.beta < right.beta ? -1 : 1;
}

export const formatReleaseVersion = (version: ReleaseVersion) => `${version.core.join('.')}${version.beta === null ? '' : `-beta.${version.beta}`}`;

const githubUrl = (prefix: string) =>
  z
    .string()
    .max(500)
    .url()
    .refine((value) => {
      try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.hostname === 'github.com' && url.pathname.startsWith(prefix);
      } catch {
        return false;
      }
    });

const assetSchema = z.object({
  name: z.string().max(200),
  size: z.number().int().nonnegative(),
  digest: z.string().max(100).nullable().optional(),
  browser_download_url: githubUrl(`/${OFFICIAL_REPOSITORY}/releases/download/`),
});

const releaseSchema = z.object({
  tag_name: z.string().max(64),
  body: z.string().max(100_000).nullable().optional(),
  draft: z.boolean(),
  prerelease: z.boolean(),
  html_url: githubUrl(`/${OFFICIAL_REPOSITORY}/releases/`),
  published_at: z.string().max(40).nullable().optional(),
  assets: z.array(assetSchema).max(100),
});

const releasesSchema = z.array(z.unknown()).max(100);

export type UpdateRelease = {
  version: string;
  channel: UpdateChannel;
  notes: string;
  publishedAt: string | null;
  releaseUrl: string;
  /** Instalador desta plataforma, com o SHA-256 publicado pelo GitHub quando existe. */
  asset: { name: string; size: number; sha256: string | null } | null;
};

/**
 * Notas de versão seguras para exibir como texto puro.
 *
 * Remove HTML, imagens e links de Markdown (fica o texto do link), cercas de
 * código, marcação de título e ênfase, e caracteres de controle e de inversão
 * de direção; colapsa linhas em branco e corta no limite.
 */
export function sanitizeNotes(body: string | null | undefined): string {
  if (!body) return '';
  const text = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.length > MAX_NOTES_CHARS ? `${text.slice(0, MAX_NOTES_CHARS - 1).trimEnd()}…` : text;
}

/**
 * A release mais nova do canal acima da versão em execução, ou `null`.
 *
 * Entrada inválida é ignorada item a item: uma release malformada não esconde
 * as outras, e nada fora do esquema chega à resposta.
 */
export function latestRelease(
  payload: unknown,
  currentVersion: string,
  target: { platform: string; arch: string } = { platform: 'win32', arch: 'x64' },
  channel: UpdateChannel = 'stable',
): UpdateRelease | null {
  const current = parseReleaseVersion(currentVersion);
  const list = releasesSchema.safeParse(payload);
  if (!current || !list.success) return null;

  let best: { version: ReleaseVersion; release: z.infer<typeof releaseSchema> } | null = null;
  for (const raw of list.data) {
    const parsed = releaseSchema.safeParse(raw);
    if (!parsed.success || parsed.data.draft) continue;
    const version = parseReleaseVersion(parsed.data.tag_name);
    if (!version) continue;
    const isBeta = version.beta !== null;
    // A marcação do GitHub e a tag precisam concordar; o canal estável nunca vê beta.
    if (parsed.data.prerelease !== isBeta || (isBeta && channel !== 'beta')) continue;
    if (compareReleaseVersions(version, current) <= 0) continue;
    if (!best || compareReleaseVersions(version, best.version) > 0) best = { version, release: parsed.data };
  }
  if (!best) return null;

  const version = formatReleaseVersion(best.version);
  const name = installerAssetName(version, target.platform, target.arch);
  const asset = name ? best.release.assets.find((candidate) => candidate.name === name) : undefined;
  const digest = asset?.digest && /^sha256:[a-f0-9]{64}$/i.test(asset.digest) ? asset.digest.slice(7).toLowerCase() : null;
  return {
    version,
    channel: best.version.beta === null ? 'stable' : 'beta',
    notes: sanitizeNotes(best.release.body),
    publishedAt: best.release.published_at ?? null,
    releaseUrl: best.release.html_url,
    asset: asset ? { name: asset.name, size: asset.size, sha256: digest } : null,
  };
}

/** A release estável mais nova acima da versão em execução, ou `null`. */
export function latestStableRelease(payload: unknown, currentVersion: string, target?: { platform: string; arch: string }): UpdateRelease | null {
  return latestRelease(payload, currentVersion, target, 'stable');
}

export type UpdateCheck =
  | { status: 'update-available'; currentVersion: string; channel: UpdateChannel; release: UpdateRelease }
  | { status: 'up-to-date'; currentVersion: string; channel: UpdateChannel }
  | { status: 'unavailable'; currentVersion: string; channel: UpdateChannel };

type CacheEntry = { at: number; result: UpdateCheck };
const store = globalThis as typeof globalThis & { talentumUpdateCache?: Partial<Record<UpdateChannel, CacheEntry>> };

export function clearUpdateCache() {
  store.talentumUpdateCache = undefined;
}

/**
 * Consulta as releases, com cache por canal e falha silenciosa.
 *
 * `fetchImpl` é obrigatório de propósito: a rota passa o `fetch` global, e o
 * teste passa um falso. Nenhum cabeçalho identifica a pessoa.
 */
export async function checkForUpdate(options: {
  fetchImpl: typeof fetch;
  currentVersion: string;
  /** Plataforma e arquitetura deste processo; o backend roda na mesma máquina da janela. */
  target?: { platform: string; arch: string };
  channel?: UpdateChannel;
  now?: number;
}): Promise<UpdateCheck> {
  const now = options.now ?? Date.now();
  const channel = options.channel ?? 'stable';
  const cached = store.talentumUpdateCache?.[channel];
  if (cached) {
    const ttl = cached.result.status === 'unavailable' ? FAILURE_TTL_MS : SUCCESS_TTL_MS;
    if (now - cached.at < ttl && cached.result.currentVersion === options.currentVersion) return cached.result;
  }

  let result: UpdateCheck = { status: 'unavailable', currentVersion: options.currentVersion, channel };
  try {
    const response = await options.fetchImpl(RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Talentum-update-check' },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    const declared = Number(response.headers.get('content-length') ?? '0');
    const type = response.headers.get('content-type') ?? '';
    if (response.ok && type.includes('json') && declared <= MAX_RESPONSE_BYTES) {
      const text = await response.text();
      if (text.length <= MAX_RESPONSE_BYTES) {
        const release = latestRelease(JSON.parse(text), options.currentVersion, options.target, channel);
        result = release
          ? { status: 'update-available', currentVersion: options.currentVersion, channel, release }
          : { status: 'up-to-date', currentVersion: options.currentVersion, channel };
      }
    }
  } catch {
    // Sem rede, tempo esgotado, JSON inválido: nada aparece para a pessoa.
  }
  store.talentumUpdateCache = { ...store.talentumUpdateCache, [channel]: { at: now, result } };
  return result;
}

/** Preferência local de adiamento: `{ version, until }` em `UserPreference`. */
export const POSTPONE_PREFERENCE_KEY = 'updates.postponed';
/** Preferência local do canal: `stable` (padrão) ou `beta`, em `UserPreference`. */
export const CHANNEL_PREFERENCE_KEY = 'updates.channel';

/** Canal guardado; qualquer valor desconhecido, ou nenhum, vale como estável. */
export function parseChannel(raw: string | null | undefined): UpdateChannel {
  return raw === 'beta' ? 'beta' : 'stable';
}

export function isPostponed(raw: string | null | undefined, version: string, now: number): boolean {
  if (!raw) return false;
  try {
    const value = JSON.parse(raw) as { version?: unknown; until?: unknown };
    return value.version === version && typeof value.until === 'number' && value.until > now;
  } catch {
    return false;
  }
}
