/* Limite de ritmo da API local (docs/SECURITY.md, "Rate limiting and abuse protection").

   Toda chamada funcional pede antes um código de ação, e todo código é de uso
   único: limitar a emissão limita, num só ponto, todas as leituras e escritas.
   O app local tem uma pessoa e um endereço (o loopback), então os baldes são
   por tipo de ação, não por cliente:

   - `all`: qualquer código. Segura a memória do mapa de códigos e a CPU quando
     outro processo da máquina dispara pedidos sem parar.
   - `public`: códigos das quatro rotas do cofre que funcionam sem sessão. É o
     único caminho aberto a quem não tem a senha.
   - `write`: códigos de POST, PUT, PATCH e DELETE.
   - `kdf`: rotas que derivam chave com scrypt (128 MiB e ~0,5 s por pedido):
     senha, código de recuperação, autenticador e backup cifrado. O desbloqueio
     já tem atraso progressivo depois de cinco erros; este balde limita também
     as cinco primeiras e as rotas que não passam por ele.
   - `heavy`: importação de extrato, pontos de restauração e exclusão de dados,
     que leem arquivos inteiros ou copiam o banco.

   Os valores ficam muito acima do uso de uma pessoa (uma tela pede de 1 a 15
   códigos) e da suíte ponta a ponta (4 workers no mesmo servidor). Janela fixa
   de 60 s, em memória: reiniciar o backend zera os contadores, como zera as
   sessões. O estado fica em `globalThis` pelo mesmo motivo dos códigos de ação.

   Sem imports de alias: o executor de testes do Node importa este módulo. */

export type RateRule = { limit: number; windowMs: number };

export const RATE_RULES = {
  all: { limit: 6000, windowMs: 60_000 },
  public: { limit: 600, windowMs: 60_000 },
  write: { limit: 600, windowMs: 60_000 },
  kdf: { limit: 20, windowMs: 60_000 },
  heavy: { limit: 60, windowMs: 60_000 },
} as const satisfies Record<string, RateRule>;

export type RateBucket = keyof typeof RATE_RULES;

const KDF_PATHS = new Set([
  '/api/vault/setup',
  '/api/vault/unlock',
  '/api/vault/recover',
  '/api/vault/password',
  '/api/vault/recovery-code',
  '/api/vault/totp',
  '/api/vault/totp/disable',
  '/api/encrypted-backups',
  '/api/encrypted-backups/restore',
]);

const HEAVY_PATHS = [
  /^\/api\/imports(?:\/inspect)?$/,
  /^\/api\/card-statements\/[^/]+\/items\/import$/,
  /^\/api\/restore-points$/,
  /^\/api\/restore-points\/[^/]+\/restore$/,
  /^\/api\/local-data\/deletion$/,
];

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Baldes que um código para `method path` consome. */
export function bucketsFor(method: string, path: string, isPublic: boolean): RateBucket[] {
  const buckets: RateBucket[] = ['all'];
  if (isPublic) buckets.push('public');
  if (!WRITE_METHODS.has(method)) return buckets;
  buckets.push('write');
  if (KDF_PATHS.has(path)) buckets.push('kdf');
  if (HEAVY_PATHS.some((pattern) => pattern.test(path))) buckets.push('heavy');
  return buckets;
}

type Window = { startedAt: number; count: number };
const store = globalThis as typeof globalThis & { talentumRateWindows?: Map<RateBucket, Window> };
store.talentumRateWindows ??= new Map();
const windows = store.talentumRateWindows;

function current(bucket: RateBucket, now: number): Window {
  const rule = RATE_RULES[bucket];
  const existing = windows.get(bucket);
  if (existing && now - existing.startedAt < rule.windowMs) return existing;
  const fresh = { startedAt: now, count: 0 };
  windows.set(bucket, fresh);
  return fresh;
}

export type RateVerdict = { ok: true } | { ok: false; bucket: RateBucket; retryAfterSeconds: number };

/**
 * Conta um pedido em todos os baldes, ou em nenhum: um pedido recusado por um
 * balde não gasta a cota dos outros. Síncrono, então dois pedidos simultâneos
 * nunca leem a mesma contagem.
 */
export function take(buckets: RateBucket[], now = Date.now()): RateVerdict {
  for (const bucket of buckets) {
    const window = current(bucket, now);
    if (window.count >= RATE_RULES[bucket].limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((window.startedAt + RATE_RULES[bucket].windowMs - now) / 1000));
      return { ok: false, bucket, retryAfterSeconds };
    }
  }
  for (const bucket of buckets) current(bucket, now).count += 1;
  return { ok: true };
}

/** Somente para teste. */
export function resetRateLimits(): void {
  windows.clear();
}
