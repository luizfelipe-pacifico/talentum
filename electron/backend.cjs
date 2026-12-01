/* Backend local do aplicativo empacotado, num processo utilitário do Electron.

   O servidor standalone do Next roda em `utilityProcess.fork`, não no binário do
   Electron usado como Node (`ELECTRON_RUN_AS_NODE`). Assim o fusível `runAsNode`
   fica desligado no instalador: nenhum programa consegue usar o executável do
   Talentum como um Node qualquer (docs/SECURITY.md, item 20).

   O processo recebe só o ambiente que o servidor usa (`backendEnvironment`): o
   resto do ambiente de quem abriu o app não chega a ele, então uma variável
   plantada no perfil (TALENTUM_VAULT_FILE, TALENTUM_LOCAL_KEY_FILE, NODE_OPTIONS)
   não muda onde ficam o cofre e a chave. O segredo de bootstrap vai por
   mensagem (`postMessage`), nunca pelo ambiente nem pela linha de comando: no
   Linux, o ambiente inicial de um processo é legível em /proc/<pid>/environ
   por outros programas do mesmo usuário.

   Usado por electron/main.cjs e pelo teste de fumaça do pacote
   (scripts/desktop-smoke-host.cjs), para que os dois subam o servidor do mesmo jeito. */

const path = require('node:path');

/** Nome do arquivo de entrada, copiado para dentro do standalone por scripts/desktop-prepare.mjs. */
const ENTRY_FILE = 'talentum-backend-entry.cjs';

/* Variáveis do sistema que o Node e as bibliotecas nativas precisam para achar a
   pasta temporária, o fuso e as DLLs do Windows. Nada do Talentum vem daqui. */
const SYSTEM_VARIABLES = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'windir', 'WINDIR', 'SystemDrive', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'LANG', 'LC_ALL', 'TZ'];

function backendEnvironment(source, { port, databasePath, migrationsDir }) {
  const environment = {};
  for (const name of SYSTEM_VARIABLES) if (typeof source[name] === 'string') environment[name] = source[name];
  return {
    ...environment,
    NODE_ENV: 'production',
    NEXT_TELEMETRY_DISABLED: '1',
    HOSTNAME: '127.0.0.1',
    PORT: String(port),
    DATABASE_URL: `file:${databasePath.replaceAll('\\', '/')}`,
    /* Sem `prisma migrate deploy`: o banco é cifrado e só abre com a senha. O backend
       aplica as migrations pela conexão cifrada no desbloqueio (src/server/vault/migrations.ts). */
    TALENTUM_MIGRATIONS_DIR: migrationsDir,
  };
}

/**
 * Sobe o servidor standalone num processo utilitário e entrega o segredo por mensagem.
 * `stdio` é 'ignore' no app: o Next pode registrar texto de requisição no console.
 */
function startBackend({ utilityProcess, standalone, port, databasePath, migrationsDir, secret, environment = process.env, stdio = 'ignore' }) {
  const child = utilityProcess.fork(path.join(standalone, ENTRY_FILE), [], {
    cwd: standalone,
    env: backendEnvironment(environment, { port, databasePath, migrationsDir }),
    stdio,
    serviceName: 'Talentum backend',
  });
  child.postMessage({ type: 'start', secret });
  return child;
}

/**
 * Encerramento: pede ao processo que saia sozinho e, se ele não sair no prazo,
 * encerra à força. Em qualquer caso a chave do cofre sai da memória com ele.
 */
function stopBackend(child, timeoutMs = 3000) {
  return new Promise((resolve) => {
    if (!child || child.pid === undefined) return resolve();
    const timer = setTimeout(() => {
      child.kill();
      resolve();
    }, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.postMessage({ type: 'shutdown' });
    } catch {
      child.kill();
    }
  });
}

module.exports = { ENTRY_FILE, SYSTEM_VARIABLES, backendEnvironment, startBackend, stopBackend };
