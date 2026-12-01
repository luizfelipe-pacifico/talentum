import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/* Workflow `Release` (docs/BEST_PRACTICES.md, "Releases"; docs/SECURITY.md,
   "Release integrity"). As regras comuns a todo workflow (actions por SHA,
   `persist-credentials: false`, sem segredo em pull request) ficam em
   tests/regression/ci-supply-chain.test.mjs; aqui ficam as da release. */

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const release = await read('.github/workflows/release.yml');
const desktop = await read('.github/workflows/desktop.yml');

/** Texto de um job, do nome até o próximo job de mesmo recuo. */
const job = (name) => {
  const start = release.indexOf(`\n  ${name}:\n`);
  assert.ok(start > 0, `job ${name}`);
  const next = release.slice(start + 1).search(/\n {2}[a-z-]+:\n/);
  return next < 0 ? release.slice(start) : release.slice(start, start + 1 + next);
};

test('só por disparo manual ou tag de versão; nunca em pull request', () => {
  const triggers = release.slice(release.indexOf('\non:'), release.indexOf('\npermissions:'));
  assert.match(triggers, /workflow_dispatch:/);
  assert.match(triggers, /push:\n\s+tags:\n\s+- 'v\[0-9\]\+\.\[0-9\]\+\.\[0-9\]\+'\n\s+- 'v\[0-9\]\+\.\[0-9\]\+\.\[0-9\]\+-beta\.\[0-9\]\+'/);
  assert.doesNotMatch(triggers, /pull_request|branches:|schedule:|workflow_run:/);
});

test('privilégio mínimo: só o job que publica escreve, e só o necessário', () => {
  assert.match(release, /^permissions:\n {2}contents: read\n/m);
  const publish = job('publish');
  const permissions = publish.slice(publish.indexOf('permissions:'), publish.indexOf('    env:'));
  assert.deepEqual([...permissions.matchAll(/^\s{6}([a-z-]+): (\w+)/gm)].map((match) => `${match[1]}=${match[2]}`), [
    'contents=write',
    'id-token=write',
    'attestations=write',
  ]);
  for (const name of ['version', 'build']) assert.doesNotMatch(job(name), /: write/, name);
  assert.match(publish, /environment: release/, 'o segredo fica num ambiente que pode exigir aprovação');
});

test('reaproveita o Desktop por workflow_call em vez de copiar a matriz', () => {
  assert.match(desktop, /^ {2}workflow_call:/m);
  assert.match(job('build'), /uses: \.\/\.github\/workflows\/desktop\.yml/);
  assert.doesNotMatch(job('build'), /secrets: inherit/, 'o Desktop não recebe segredo');
  assert.doesNotMatch(release, /exec electron-builder|matrix:/, 'a matriz de empacotamento vive só no Desktop');
  // Grupos de concorrência diferentes: o chamado usa o nome de quem chama.
  assert.match(desktop, /group: \$\{\{ github\.workflow \}\}-desktop-\$\{\{ github\.ref \}\}/);
  assert.match(release, /group: publish-release-\$\{\{ github\.ref \}\}\n\s+cancel-in-progress: false/);
});

test('o segredo de assinatura é opcional, fica num só passo e nunca chega ao shell como texto', () => {
  const secrets = [...release.matchAll(/\$\{\{ secrets\.([A-Z_]+)[^}]*\}\}/g)].map((match) => match[0]);
  assert.deepEqual(secrets, ["${{ secrets.RELEASE_SIGNING_KEY != '' }}", '${{ secrets.RELEASE_SIGNING_KEY }}']);
  const sign = release.slice(release.indexOf('- name: Sign the manifest'), release.indexOf('- name: Unsigned manifest notice'));
  assert.match(sign, /if: env\.HAS_SIGNING_KEY == 'true'/);
  assert.match(sign, /env:\n\s+RELEASE_SIGNING_KEY: \$\{\{ secrets\.RELEASE_SIGNING_KEY \}\}/);
  assert.match(sign, /--key-env RELEASE_SIGNING_KEY/, 'o script lê a chave do ambiente');
  assert.match(release, /- name: Unsigned manifest notice\n\s+if: env\.HAS_SIGNING_KEY != 'true'/, 'sem segredo a release segue, avisando');
  // Nenhum valor de entrada ou de evento interpolado direto num `run:` (injeção de script).
  for (const [, script] of release.matchAll(/run: (\|\n(?:\s{10}.*\n)+|.*\n)/g)) assert.doesNotMatch(script, /\$\{\{/, script);
});

test('gera SBOM, manifesto, somas, proveniência e só um rascunho de release', () => {
  const order = ['check-assets', 'pnpm sbom --sbom-format cyclonedx', 'release-manifest.mjs create', 'release-manifest.mjs sign', 'SHA256SUMS.txt', 'actions/attest-build-provenance@', 'gh release create'];
  const jobs = release.slice(release.indexOf('\njobs:'));
  const positions = order.map((needle) => jobs.indexOf(needle));
  for (const [index, position] of positions.entries()) assert.ok(position > 0, order[index]);
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'nesta ordem: as somas cobrem manifesto, assinatura e SBOM');
  assert.match(release, /subject-checksums: release-assets\/SHA256SUMS\.txt/);
  assert.match(release, /if: \$\{\{ !github\.event\.repository\.private \}\}/);
  assert.match(release, /flags=\(--draft /, 'sempre rascunho; publicar é decisão do mantenedor');
  assert.match(release, /if \[ "\$CHANNEL" = beta \]; then flags\+=\(--prerelease\); fi/);
  assert.match(release, /gh release view "v\$\{VERSION\}"/, 'não sobrescreve uma release existente');
  assert.doesNotMatch(release, /--publish always|gh release edit|--latest/);
});
