import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* Defeito (docs/SECURITY.md, item aberto 20): o backend empacotado subia com o
   binário do Electron usado como Node (`ELECTRON_RUN_AS_NODE=1`), o que obrigava
   o fusível `runAsNode` a ficar ligado no instalador. Com ele ligado, qualquer
   programa do usuário podia rodar código arbitrário pelo executável assinado do
   Talentum. O processo também herdava o ambiente inteiro de quem abriu o app
   (uma variável plantada mudava onde ficam o cofre e a chave) e recebia o
   segredo de bootstrap pelo ambiente, legível em /proc/<pid>/environ.

   Agora o servidor roda em `utilityProcess.fork` (electron/backend.cjs), com o
   ambiente mínimo e o segredo por mensagem. Este teste exercita o módulo com
   um `utilityProcess` falso e a entrada real num Node separado; o pacote de
   verdade é aberto por `pnpm desktop:smoke`. */

const root = new URL('../../', import.meta.url);
const require = createRequire(import.meta.url);
const backend = require('../../electron/backend.cjs');
const read = (path) => readFile(new URL(path, root), 'utf8');
const SECRET = 'A'.repeat(43);

test('o processo principal não usa ELECTRON_RUN_AS_NODE e o fusível está desligado', async () => {
  const main = await read('electron/main.cjs');
  const { build } = JSON.parse(await read('package.json'));
  assert.doesNotMatch(main, /ELECTRON_RUN_AS_NODE/);
  assert.doesNotMatch(main, /spawn\(process\.execPath/);
  assert.match(main, /startBackend\(\{\s*utilityProcess,/);
  assert.equal(build.electronFuses.runAsNode, false);
});

test('o backend recebe só o ambiente que usa, sem o segredo', () => {
  const source = {
    PATH: '/usr/bin',
    HOME: '/home/sintetico',
    TALENTUM_VAULT_FILE: '/tmp/cofre-plantado.vault',
    TALENTUM_LOCAL_KEY_FILE: '/tmp/chave-plantada.key',
    NODE_OPTIONS: '--require /tmp/plantado.js',
    ELECTRON_RUN_AS_NODE: '1',
    TALENTUM_LOCAL_BOOTSTRAP_SECRET: SECRET,
  };
  const environment = backend.backendEnvironment(source, { port: 41234, databasePath: 'C:\\Users\\sintetico\\talentum-local.db', migrationsDir: '/opt/Talentum/resources/migrations' });
  assert.deepEqual(Object.keys(environment).sort(), ['DATABASE_URL', 'HOME', 'HOSTNAME', 'NEXT_TELEMETRY_DISABLED', 'NODE_ENV', 'PATH', 'PORT', 'TALENTUM_MIGRATIONS_DIR'].sort());
  assert.equal(environment.HOSTNAME, '127.0.0.1');
  assert.equal(environment.PORT, '41234');
  assert.equal(environment.NODE_ENV, 'production');
  assert.equal(environment.DATABASE_URL, 'file:C:/Users/sintetico/talentum-local.db');
  assert.equal(environment.TALENTUM_MIGRATIONS_DIR, '/opt/Talentum/resources/migrations');
});

test('startBackend usa utilityProcess.fork e manda o segredo por mensagem', () => {
  const calls = [];
  const child = Object.assign(new EventEmitter(), { pid: 4242, postMessage: (message) => calls.push(['postMessage', message]) });
  const utilityProcess = {
    fork: (...args) => {
      calls.push(['fork', ...args]);
      return child;
    },
  };
  const returned = backend.startBackend({ utilityProcess, standalone: '/opt/Talentum/resources/standalone', port: 41234, databasePath: '/tmp/talentum-local.db', migrationsDir: '/opt/m', secret: SECRET, environment: { PATH: '/usr/bin' } });
  assert.equal(returned, child);
  const [, modulePath, args, options] = calls[0];
  assert.equal(modulePath, join('/opt/Talentum/resources/standalone', backend.ENTRY_FILE));
  assert.deepEqual(args, [], 'nada pela linha de comando');
  assert.equal(options.cwd, '/opt/Talentum/resources/standalone');
  assert.equal(options.stdio, 'ignore');
  assert.ok(!JSON.stringify(options).includes(SECRET), 'o segredo não vai no ambiente nem nas opções');
  assert.deepEqual(calls[1], ['postMessage', { type: 'start', secret: SECRET }]);
});

test('stopBackend pede o encerramento e força só depois do prazo', async () => {
  const polite = Object.assign(new EventEmitter(), { pid: 1, kill: () => assert.fail('não deveria forçar'), postMessage: (message) => message.type === 'shutdown' && setImmediate(() => polite.emit('exit', 0)) });
  await backend.stopBackend(polite, 1000);

  let killed = false;
  const stuck = Object.assign(new EventEmitter(), { pid: 2, kill: () => (killed = true), postMessage: () => {} });
  await backend.stopBackend(stuck, 20);
  assert.equal(killed, true);
  await backend.stopBackend(undefined);
});

test('a entrada do processo utilitário só carrega o servidor depois da mensagem válida', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'talentum-entry-'));
  try {
    await copyFile(new URL('electron/backend-entry.cjs', root), join(directory, backend.ENTRY_FILE));
    // Servidor falso: informa se o segredo chegou ao ambiente em memória.
    await writeFile(join(directory, 'server.js'), "process.stdout.write(JSON.stringify({ secret: process.env.TALENTUM_LOCAL_BOOTSTRAP_SECRET ?? null }));\n");
    // `process.parentPort` do Electron, simulado: entrega a mensagem indicada em SIMULATED_MESSAGE.
    await writeFile(
      join(directory, 'parent-port.cjs'),
      "const { EventEmitter } = require('node:events'); const port = new EventEmitter(); process.parentPort = port; setImmediate(() => port.emit('message', { data: JSON.parse(process.env.SIMULATED_MESSAGE) }));\n",
    );
    const runEntry = (message) =>
      spawnSync(process.execPath, ['-r', join(directory, 'parent-port.cjs'), join(directory, backend.ENTRY_FILE)], {
        env: { PATH: process.env.PATH, SIMULATED_MESSAGE: JSON.stringify(message) },
        encoding: 'utf8',
      });

    const started = runEntry({ type: 'start', secret: SECRET });
    assert.equal(started.status, 0, started.stderr);
    assert.deepEqual(JSON.parse(started.stdout), { secret: SECRET });

    for (const invalid of [{ type: 'start', secret: 'curto' }, { type: 'outro', secret: SECRET }, { type: 'start' }]) {
      const refused = runEntry(invalid);
      assert.equal(refused.status, 1, JSON.stringify(invalid));
      assert.equal(refused.stdout, '', 'o servidor não foi carregado');
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('o pacote leva a entrada ao lado do server.js e as migrations como recurso', async () => {
  const prepare = await read('scripts/desktop-prepare.mjs');
  assert.match(prepare, /cp\('electron\/backend-entry\.cjs', '\.next\/standalone\/talentum-backend-entry\.cjs'/);
  const { build } = JSON.parse(await read('package.json'));
  assert.ok(build.extraResources.some((entry) => entry.from === 'prisma/migrations' && entry.to === 'migrations'));
  assert.ok(build.files.includes('!electron/backend-entry.cjs'), 'a entrada não precisa ir também no app.asar');
});
