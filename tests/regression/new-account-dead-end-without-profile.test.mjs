import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/* Antes do primeiro acesso não existe perfil local, e toda escrita responde
   200 com `{ hasProfile: false }` (src/server/http.ts, guardWithProfile). A
   lista de contas tratava "sem perfil" como "sem contas" e mandava a pessoa a
   `/contas/nova`; o formulário lia a resposta como falha e mostrava "A conta
   não pôde ser criada.", sem dizer o motivo nem o caminho. Achado no teste
   manual de 30/11/2026. As duas telas precisam levar ao primeiro acesso. */

const root = new URL('../../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

test('a lista de contas sem perfil leva ao primeiro acesso, não ao formulário', async () => {
  const source = await read('src/components/accounts.tsx');
  assert.doesNotMatch(
    source,
    /!state\.payload\.hasProfile \|\| state\.payload\.accounts\.length === 0/,
    'sem perfil e sem contas não podem cair no mesmo estado',
  );
  assert.match(source, /if \(!state\.payload\.hasProfile\) return <ProfileRequired \/>;/, 'falta o estado próprio de quem ainda não tem perfil');
  const required = source.slice(source.indexOf('export function ProfileRequired'));
  assert.match(required.slice(0, 900), /href="\/onboarding"/, 'o estado sem perfil não leva ao primeiro acesso');
});

test('o formulário de nova conta reconhece a falta de perfil', async () => {
  const source = await read('src/components/accounts.tsx');
  const page = source.slice(source.indexOf('export function NewAccountPage'));
  assert.match(page, /hasProfile/, 'o formulário ignora a resposta sem perfil');
  assert.match(page, /'account' in payload[\s\S]{0,120}setNoProfile\(true\)/, 'a resposta sem perfil da gravação não é reconhecida');
  assert.match(page, /return <ProfileRequired \/>/, 'o formulário não oferece o caminho do primeiro acesso');
});

test('a criação rápida da importação explica a falta de perfil', async () => {
  const source = await read('src/components/import-wizard.tsx');
  const form = source.slice(source.indexOf('function NewAccountForm'));
  assert.match(form.slice(0, 2000), /'account' in payload[\s\S]{0,200}primeiro acesso/);
});
