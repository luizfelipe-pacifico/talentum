/* Entrada do processo utilitário do backend (electron/backend.cjs).

   Roda dentro do `utilityProcess` do Electron, na pasta do servidor standalone
   (scripts/desktop-prepare.mjs copia este arquivo para lá). Espera a primeira
   mensagem do processo principal, que traz o segredo de bootstrap por canal
   privado, põe o segredo no ambiente deste processo (a cópia em memória, que
   não aparece em /proc/<pid>/environ) e só então carrega o servidor do Next.
   Uma mensagem de encerramento faz o processo sair sozinho. */

const path = require('node:path');

const SECRET = /^[A-Za-z0-9_-]{43}$/;

process.parentPort.once('message', (event) => {
  const message = event?.data;
  if (message?.type !== 'start' || typeof message.secret !== 'string' || !SECRET.test(message.secret)) {
    process.exit(1);
    return;
  }
  process.env.TALENTUM_LOCAL_BOOTSTRAP_SECRET = message.secret;
  process.parentPort.on('message', (next) => {
    if (next?.data?.type === 'shutdown') process.exit(0);
  });
  require(path.join(__dirname, 'server.js'));
});
