/* Teste de fumaça do pacote desktop, no sistema em que ele foi gerado.

   Uso: `pnpm desktop:smoke` depois de `pnpm desktop:build:<sistema>`, ou com a
   pasta do app instalado: `/opt/Talentum` (.deb), `/Applications` (macOS),
   `%LOCALAPPDATA%\Programs\Talentum` (Windows) ou o AppImage extraído.

   Os testes unitários e ponta a ponta rodam contra o código-fonte e já deixaram
   passar um pacote que nem abria (docs/MEMORY-AI.md, 20/11/2026). Este script
   abre o pacote de verdade, em `release/`, com dados num diretório temporário,
   nunca no perfil de quem roda:

   1. pacote: os fusíveis gravados no binário batem com `build.electronFuses`
      (`runAsNode` desligado) e o app vem num app.asar;
   2. backend: o servidor do pacote, num processo utilitário do Electron como o
      processo principal faz (scripts/desktop-smoke-host.cjs, com o Electron do
      repositório, porque o app empacotado não entrega o segredo de bootstrap a
      ninguém), responde à saúde, recusa código de ação sem o segredo, cria o
      cofre, grava o banco cifrado, cria perfil e conta, inspeciona um PDF
      sintético na thread isolada, bloqueia e desbloqueia;
   3. aplicativo: o executável abre a janela, sobe o backend num processo
      utilitário numa porta do loopback, recusa código de ação sem o segredo e
      serve a tela inicial; no Linux, o segredo não aparece no ambiente do
      processo do backend; depois é encerrado.

   Toda senha e todo extrato aqui são sintéticos. Com SMOKE_SCREENSHOT=<arquivo>
   (macOS e Windows) guarda uma captura da tela com a janela aberta. */

import { spawn, execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { buildPdf, tableLines } from '../tests/helpers/synthetic-pdf.mjs';

const run = promisify(execFile);
/* O lsof sai com código 1 quando algum filtro não acha nada ou quando avisa
   sobre um sistema de arquivos que não consegue ler, mesmo tendo listado as
   portas pedidas: a saída vale do mesmo jeito. */
const lsof = (args) => run('lsof', args).catch((error) => ({ stdout: String(error.stdout ?? '') }));
const release = path.resolve(process.argv[2] ?? 'release');
const PASSWORD = 'cofre sintetico do teste de fumaca';

/** Executável e pasta `resources` do pacote deste sistema: o desempacotado em
    `release/` ou o instalado (pasta do app no Windows, /Applications no macOS,
    /opt/Talentum ou o AppImage extraído no Linux). */
function locatePackage() {
  if (process.platform === 'win32') {
    const dir = existsSync(path.join(release, 'Talentum.exe')) ? release : path.join(release, 'win-unpacked');
    const exe = path.join(dir, 'Talentum.exe');
    return { exe, fuseBinary: exe, resources: path.join(dir, 'resources') };
  }
  if (process.platform === 'darwin') {
    // O electron-builder usa `mac` para x64 e `mac-arm64` para Apple silicon.
    for (const name of ['.', 'mac-arm64', 'mac', 'mac-universal']) {
      const app = path.join(release, name, 'Talentum.app');
      if (existsSync(app)) {
        return {
          exe: path.join(app, 'Contents', 'MacOS', 'Talentum'),
          // No macOS os fusíveis ficam no framework do Electron, não no executável.
          fuseBinary: path.join(app, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Electron Framework'),
          resources: path.join(app, 'Contents', 'Resources'),
        };
      }
    }
    throw new Error(`nenhum Talentum.app em ${release}`);
  }
  // `release/linux-unpacked` do build, /opt/Talentum do .deb ou o squashfs-root do AppImage.
  const dir = existsSync(path.join(release, 'talentum')) ? release : path.join(release, 'linux-unpacked');
  const exe = path.join(dir, 'talentum');
  return { exe, fuseBinary: exe, resources: path.join(dir, 'resources') };
}

/* Ordem dos fusíveis na versão 1 do formato (@electron/fuses, FuseV1Options). */
const FUSE_ORDER = [
  'runAsNode',
  'enableCookieEncryption',
  'enableNodeOptionsEnvironmentVariable',
  'enableNodeCliInspectArguments',
  'enableEmbeddedAsarIntegrityValidation',
  'onlyLoadAppFromAsar',
  'loadBrowserProcessSpecificV8Snapshot',
  'grantFileProtocolExtraPrivileges',
];
const FUSE_SENTINEL = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX', 'ascii');

/** Fusíveis gravados no binário: depois do sentinela vêm versão, quantidade e um byte '0'/'1' por fusível. */
async function readFuses(file) {
  const binary = await readFile(file);
  const at = binary.indexOf(FUSE_SENTINEL);
  if (at === -1) throw new Error('sentinela dos fusíveis não encontrado no binário');
  const version = binary[at + FUSE_SENTINEL.length];
  const count = binary[at + FUSE_SENTINEL.length + 1];
  if (version !== 1) throw new Error(`formato de fusíveis desconhecido: ${version}`);
  const fuses = {};
  for (let index = 0; index < Math.min(count, FUSE_ORDER.length); index += 1) {
    const value = String.fromCharCode(binary[at + FUSE_SENTINEL.length + 2 + index]);
    fuses[FUSE_ORDER[index]] = value === '1' ? true : value === '0' ? false : null;
  }
  return fuses;
}

async function smokePackage(pkg) {
  console.log('Pacote');
  const { build } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const fuses = await readFuses(pkg.fuseBinary);
  expect(fuses.runAsNode === false, 'o fusível runAsNode está desligado: o executável não roda como Node');
  for (const [name, wanted] of Object.entries(build.electronFuses)) {
    expect(fuses[name] === wanted, `fusível ${name} = ${wanted}`);
  }
  expect(existsSync(path.join(pkg.resources, 'app.asar')) && !existsSync(path.join(pkg.resources, 'app')), 'o app vem num app.asar, sem pasta app/ solta');
  expect(existsSync(path.join(pkg.resources, 'standalone', 'talentum-backend-entry.cjs')), 'a entrada do processo utilitário está no standalone');
  expect(existsSync(path.join(pkg.resources, 'migrations', 'migration_lock.toml')), 'as migrations estão nos recursos');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function healthy(base) {
  try {
    const response = await fetch(`${base}/api/health/live`, { signal: AbortSignal.timeout(2000) });
    return response.ok;
  } catch {
    return false;
  }
}

async function waitFor(check, what, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await sleep(500);
  }
  throw new Error(`tempo esgotado: ${what}`);
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`  ok  ${message}`);
}

/** Cliente mínimo do protocolo de código de ação, com o segredo de bootstrap do pacote. */
function client(base, bootstrap) {
  let cookie = '';
  return async function call(method, route, { json, form } = {}) {
    const issued = await fetch(`${base}/api/action-codes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Talentum-Bootstrap': bootstrap, ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify({ method, path: route }),
    });
    if (!issued.ok) return { status: issued.status, payload: await issued.json().catch(() => null) };
    const { actionCode } = await issued.json();
    const headers = { 'X-Action-Code': actionCode, ...(cookie ? { Cookie: cookie } : {}) };
    let body;
    if (form) body = form;
    else if (json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    }
    const response = await fetch(`${base}${route}`, { method, headers, body });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return { status: response.status, payload: await response.json().catch(() => null) };
  };
}

/** Electron do repositório (devDependency), a mesma versão que o electron-builder empacota. */
function repositoryElectron() {
  return createRequire(import.meta.url)('electron');
}

async function smokeBackend(pkg, dataDir) {
  console.log('Backend empacotado');
  await mkdir(dataDir, { recursive: true });
  const port = await freePort();
  const bootstrap = randomBytes(32).toString('base64url');
  const databasePath = path.join(dataDir, 'talentum-local.db');
  const home = path.join(dataDir, 'home');
  await mkdir(home, { recursive: true });
  const host = fileURLToPath(new URL('./desktop-smoke-host.cjs', import.meta.url));
  /* Sem janela e sem conteúdo web: no Linux o hospedeiro roda sem tela
     (`--ozone-platform=headless`) e sem o sandbox do Chromium, que o Ubuntu
     24.04 recusa para o Electron do node_modules (o pacote instalado tem o
     próprio chrome-sandbox). Dados do hospedeiro no diretório temporário. */
  const server = spawn(
    repositoryElectron(),
    [...(process.platform === 'linux' ? ['--ozone-platform=headless', '--no-sandbox'] : []), `--user-data-dir=${path.join(dataDir, 'host')}`, host],
    {
      env: {
        ...process.env,
        ...(process.platform === 'linux' ? { HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') } : {}),
        SMOKE_RESOURCES: pkg.resources,
        SMOKE_DATA_DIR: dataDir,
        SMOKE_PORT: String(port),
        SMOKE_BOOTSTRAP: bootstrap,
      },
      stdio: ['ignore', 'inherit', 'inherit'],
    },
  );
  let exited = null;
  server.once('exit', (code, signal) => {
    exited = { code, signal };
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitFor(async () => {
      if (exited) throw new Error(`o backend empacotado encerrou ao abrir (${JSON.stringify(exited)})`);
      return healthy(base);
    }, 'o backend empacotado não respondeu à saúde');
    expect(true, 'o servidor sobe num processo utilitário do Electron e responde à saúde');

    const denied = await fetch(`${base}/api/action-codes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'GET', path: '/api/vault/status' }),
    });
    const deniedBody = await denied.json().catch(() => null);
    expect(denied.status === 403 && deniedBody?.error?.code === 'BOOTSTRAP_DENIED', 'código de ação sem o segredo de bootstrap é recusado (403)');

    const call = client(base, bootstrap);
    const status = await call('GET', '/api/vault/status');
    expect(status.payload?.state === 'uninitialized', 'banco novo começa sem cofre');
    const setup = await call('POST', '/api/vault/setup', { json: { password: PASSWORD } });
    expect(setup.status === 201, `o cofre é criado (status ${setup.status})`);
    await call('POST', '/api/vault/recovery-code/confirm');

    const handle = await open(databasePath, 'r');
    const header = Buffer.alloc(16);
    await handle.read(header, 0, 16, 0);
    await handle.close();
    expect(!header.toString('latin1').startsWith('SQLite format 3'), 'o arquivo do banco está cifrado (libSQL nativo carregou)');

    const profile = await call('POST', '/api/profile', { json: {} });
    expect(profile.status === 200 || profile.status === 201, `o perfil é criado (status ${profile.status})`);
    const account = await call('POST', '/api/accounts', {
      json: { name: 'Conta sintética do teste de fumaça', type: 'checking', institutionName: 'Instituição sintética' },
    });
    expect(account.status === 201, `a conta é criada (status ${account.status})`);

    const pdf = buildPdf([
      [
        [40, 800, 'EXTRATO DE CONTA SINTETICO'],
        [40, 785, 'Periodo ate 30/09/2026'],
        ...tableLines([
          ['01/09/2026', 'SALDO ANTERIOR', '1.000,00'],
          ['02/09/2026', 'PIX RECEBIDO FICTICIO', '500,00', '1.500,00'],
          ['03/09/2026', 'CONTA DE LUZ SINTETICA', '-120,30', '1.379,70'],
        ]),
      ],
    ]);
    const form = new FormData();
    form.set('file', new File([pdf], 'extrato-sintetico.pdf', { type: 'application/pdf' }));
    const inspected = await call('POST', '/api/imports/inspect', { form });
    expect(inspected.status === 200 && inspected.payload?.format === 'pdf', `o PDF é lido na thread isolada (status ${inspected.status})`);

    const locked = await call('POST', '/api/vault/lock');
    expect(locked.status === 200 || locked.status === 204, `o cofre bloqueia (status ${locked.status})`);
    const unlocked = await call('POST', '/api/vault/unlock', { json: { password: PASSWORD } });
    expect(unlocked.status === 200, `o cofre desbloqueia com a senha (status ${unlocked.status})`);
  } finally {
    await stopApp(server);
  }
}

/** Portas do loopback em escuta pelo app ou por um processo filho dele.

   Procura pela árvore de processos, não pelo nome: o servidor do Next troca o
   próprio título para `next-server`, e outro servidor de desenvolvimento na
   máquina responderia à mesma rota de saúde. */
async function listeningPorts(rootPid) {
  if (process.platform === 'win32') {
    const script = [
      '$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId',
      `$tree = @(${rootPid}); $grew = $true`,
      'while ($grew) { $grew = $false; foreach ($p in $all) { if ($tree -contains $p.ParentProcessId -and -not ($tree -contains $p.ProcessId)) { $tree += $p.ProcessId; $grew = $true } } }',
      'Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -ErrorAction SilentlyContinue | Where-Object { $tree -contains $_.OwningProcess } | ForEach-Object { $_.LocalPort }',
    ].join('; ');
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command', script]).catch(() => ({ stdout: '' }));
    return stdout.split(/\s+/).filter(Boolean).map(Number);
  }
  const { stdout: table } = await run('ps', ['-A', '-o', 'pid=,ppid=']);
  const parents = table.trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number));
  const tree = new Set([rootPid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, ppid] of parents) {
      if (tree.has(ppid) && !tree.has(pid)) {
        tree.add(pid);
        grew = true;
      }
    }
  }
  /* No Linux o `ss` informa o dono de cada porta; o lsof do runner do Ubuntu
     não listava nenhuma porta, nem fora do filtro. */
  if (process.platform === 'linux') {
    const { stdout: sockets } = await run('ss', ['-Hltnp']).catch((error) => ({ stdout: String(error.stdout ?? '') }));
    return sockets
      .split('\n')
      .filter((line) => [...line.matchAll(/pid=(\d+)/g)].some((match) => tree.has(Number(match[1]))))
      .map((line) => line.match(/127\.0\.0\.1:(\d+)/)?.[1])
      .filter(Boolean)
      .map(Number);
  }
  const { stdout } = await lsof(['-nP', '-a', '-p', [...tree].join(','), '-iTCP@127.0.0.1', '-sTCP:LISTEN', '-Fn']);
  return [...stdout.matchAll(/^n127\.0\.0\.1:(\d+)$/gm)].map((match) => Number(match[1]));
}

/** Linux: o processo dono da porta é do pacote, sem ELECTRON_RUN_AS_NODE, e o ambiente inicial dele não tem o segredo. */
async function inspectLinuxBackend(pkg, base) {
  const port = new URL(base).port;
  const { stdout } = await run('ss', ['-Hltnp']).catch((error) => ({ stdout: String(error.stdout ?? '') }));
  const line = stdout.split('\n').find((entry) => entry.includes(`127.0.0.1:${port} `));
  const pid = Number(line?.match(/pid=(\d+)/)?.[1]);
  expect(Number.isInteger(pid) && pid > 0, `o processo do backend foi encontrado (pid ${pid})`);
  /* O Next troca o título do processo (`next-server`), o que apaga o
     `--type=utility` de /proc/<pid>/cmdline; o executável e o ambiente
     inicial continuam valendo. */
  expect((await realpath(`/proc/${pid}/exe`)) === (await realpath(pkg.exe)), 'o backend roda no executável do pacote');
  const environment = (await readFile(`/proc/${pid}/environ`, 'utf8')).split('\0');
  expect(!environment.some((entry) => entry.startsWith('TALENTUM_LOCAL_BOOTSTRAP_SECRET=')), 'o segredo de bootstrap não aparece em /proc/<pid>/environ');
  expect(!environment.some((entry) => entry.startsWith('ELECTRON_RUN_AS_NODE=')), 'sem ELECTRON_RUN_AS_NODE no backend');
  expect(!environment.some((entry) => entry.startsWith('TALENTUM_VAULT_FILE=')), 'uma variável plantada no ambiente do app não chega ao backend');
}

async function screenshot(file) {
  if (process.platform === 'darwin') await run('screencapture', ['-x', file]);
  else if (process.platform === 'linux') await run('import', ['-window', 'root', file]);
  else if (process.platform === 'win32') {
    const script = [
      'Add-Type -AssemblyName System.Windows.Forms,System.Drawing',
      '$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
      '$i = New-Object System.Drawing.Bitmap $b.Width, $b.Height',
      '$g = [System.Drawing.Graphics]::FromImage($i)',
      '$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)',
      `$i.Save('${file.replaceAll("'", "''")}', [System.Drawing.Imaging.ImageFormat]::Png)`,
    ].join('; ');
    await run('powershell.exe', ['-NoProfile', '-Command', script]);
  }
}

/** Quando o app não sobe: processos da árvore, portas em escuta e a tela (num diálogo de erro, a mensagem aparece nela). */
async function diagnose(rootPid) {
  console.log('Diagnóstico do aplicativo');
  if (process.platform === 'win32') {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name | Format-Table -AutoSize | Out-String -Width 200']).catch(() => ({ stdout: '' }));
    console.log(stdout);
  } else {
    const { stdout } = await run('ps', ['-A', '-o', 'pid=,ppid=,command=']).catch(() => ({ stdout: '' }));
    console.log(stdout.split('\n').filter((line) => /talentum|Talentum|next-server/.test(line)).join('\n'));
    const listening = process.platform === 'linux' ? await run('ss', ['-Hltnp']).catch(() => ({ stdout: '' })) : await lsof(['-nP', '-iTCP', '-sTCP:LISTEN']);
    console.log(listening.stdout);
  }
  console.log(`processo raiz: ${rootPid}; portas da árvore: ${JSON.stringify(await listeningPorts(rootPid))}`);
  if (process.env.SMOKE_SCREENSHOT) await screenshot(path.resolve(process.env.SMOKE_SCREENSHOT)).catch(() => {});
}

async function stopApp(child) {
  if (process.platform === 'win32') await run('taskkill', ['/pid', String(child.pid), '/t', '/f']).catch(() => {});
  else child.kill('SIGTERM');
  await Promise.race([new Promise((resolve) => child.once('exit', resolve)), sleep(10_000)]);
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
}

async function smokeApp(pkg, dataDir) {
  console.log('Aplicativo empacotado');
  const home = path.join(dataDir, 'home');
  await mkdir(home, { recursive: true });
  const child = spawn(pkg.exe, [`--user-data-dir=${path.join(dataDir, 'perfil')}`], {
    /* Os dados do app ficam em --user-data-dir. No Linux a configuração também
       vai para o diretório temporário; no macOS o HOME fica o real, porque o
       Chromium guarda a chave dos cookies cifrados no Keychain da sessão, e sem
       ele o macOS abre o diálogo "Keychain Not Found" e o app espera. */
    env: {
      ...process.env,
      ...(process.platform === 'linux' ? { HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') } : {}),
      ELECTRON_ENABLE_LOGGING: '1',
      // Variável plantada: o backend recebe só o ambiente que usa, então ela não pode chegar lá.
      TALENTUM_VAULT_FILE: path.join(dataDir, 'cofre-plantado.vault'),
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  let exited = null;
  child.once('exit', (code, signal) => {
    exited = { code, signal };
  });
  try {
    const base = await waitFor(async () => {
      if (exited) throw new Error(`o aplicativo encerrou ao abrir (${JSON.stringify(exited)})`);
      for (const port of await listeningPorts(child.pid)) {
        if (await healthy(`http://127.0.0.1:${port}`)) return `http://127.0.0.1:${port}`;
      }
      return null;
    }, 'o aplicativo não subiu o backend local').catch(async (error) => {
      await diagnose(child.pid);
      throw error;
    });
    expect(true, 'o executável abre e sobe o backend no loopback');
    const denied = await fetch(`${base}/api/action-codes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'GET', path: '/api/vault/status' }),
    });
    expect(denied.status === 403 && (await denied.json().catch(() => null))?.error?.code === 'BOOTSTRAP_DENIED', 'o backend do app recebeu o segredo por mensagem e recusa quem não o tem (403)');
    if (process.platform === 'linux') await inspectLinuxBackend(pkg, base);
    const page = await fetch(`${base}/`);
    const html = await page.text();
    expect(page.ok && /<html/i.test(html), `a tela inicial é servida (status ${page.status})`);
    // A janela carrega depois da saúde; espera ela aparecer antes da captura.
    await sleep(5000);
    expect(!exited, 'o aplicativo continua aberto depois de carregar a janela');
    const files = await readdir(path.join(dataDir, 'perfil')).catch(() => []);
    expect(files.length > 0, 'os dados do teste ficam no diretório temporário');
    if (process.env.SMOKE_SCREENSHOT) await screenshot(path.resolve(process.env.SMOKE_SCREENSHOT)).catch((error) => console.warn(`captura falhou: ${error.message}`));
  } finally {
    await stopApp(child);
  }
}

const pkg = locatePackage();
if (!existsSync(pkg.exe)) throw new Error(`pacote não encontrado: ${pkg.exe}. Rode pnpm desktop:build:<sistema> antes.`);
const dataDir = await mkdtemp(path.join(tmpdir(), 'talentum-smoke-'));
try {
  await smokePackage(pkg);
  await smokeBackend(pkg, path.join(dataDir, 'backend'));
  await smokeApp(pkg, path.join(dataDir, 'app'));
  console.log('Teste de fumaça do pacote passou.');
} finally {
  await rm(dataDir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
