/* Hospedeiro do teste de fumaça do backend empacotado (scripts/desktop-smoke.mjs).

   O instalador tem o fusível `runAsNode` desligado, então o executável do
   Talentum não roda mais `server.js` como um Node qualquer, e o app empacotado
   não entrega o segredo de bootstrap a ninguém fora da própria janela. Para
   exercitar o backend do pacote de ponta a ponta (cofre, banco cifrado, PDF),
   este script roda no Electron do repositório (mesma versão que o pacote leva)
   e sobe o servidor de `<pacote>/resources/standalone` exatamente como o app:
   `startBackend` de electron/backend.cjs, num `utilityProcess`, com o segredo
   por mensagem. Não abre janela nem carrega conteúdo web.

   Entrada pelo ambiente (nunca pela linha de comando): SMOKE_RESOURCES,
   SMOKE_DATA_DIR, SMOKE_PORT e SMOKE_BOOTSTRAP. Sai com o código do servidor. */

const { app, utilityProcess } = require('electron');
const path = require('node:path');
const { startBackend, stopBackend } = require('../electron/backend.cjs');

const resources = process.env.SMOKE_RESOURCES;
const dataDir = process.env.SMOKE_DATA_DIR;
const port = Number(process.env.SMOKE_PORT);
const secret = process.env.SMOKE_BOOTSTRAP;
if (!resources || !dataDir || !Number.isInteger(port) || !secret) {
  console.error('desktop-smoke-host: ambiente incompleto');
  process.exit(2);
}

app.dock?.hide();
app.whenReady().then(() => {
  const server = startBackend({
    utilityProcess,
    standalone: path.join(resources, 'standalone'),
    port,
    databasePath: path.join(dataDir, 'talentum-local.db'),
    migrationsDir: path.join(resources, 'migrations'),
    secret,
    stdio: 'inherit',
  });
  server.once('exit', (code) => app.exit(typeof code === 'number' ? code : 1));
  const stop = () => void stopBackend(server).finally(() => app.exit(0));
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
});
// Sem janela: nada a fazer quando "todas as janelas" fecham.
app.on('window-all-closed', () => {});
