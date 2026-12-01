import { z } from 'zod';
import packageJson from '../../../../../package.json';
import { db } from '@/server/db';
import { fail, guardWithProfile, isDenied, ok, readJson } from '@/server/http';
import { CHANNEL_PREFERENCE_KEY, parseChannel, RELEASES_PAGE, UPDATE_CHANNELS, type UpdateChannel } from '@/server/updates';

/* Canal de atualização (Etapa 21): `stable` (padrão) ou `beta`.

   Guardado em `UserPreference` (`updates.channel`), no SQLite local
   criptografado; nada sai do aparelho. PUT grava o valor inteiro (upsert), então
   repetir o pedido é idempotente. O GET também devolve a versão em execução e a
   lista pública de versões, usada pela orientação de voltar a uma versão
   anterior: a URL vem daqui, nunca da interface. */

const schema = z.object({ channel: z.enum(UPDATE_CHANNELS) }).strict();

const body = (channel: UpdateChannel) => ({ hasProfile: true, channel, currentVersion: packageJson.version, releasesUrl: RELEASES_PAGE });

export async function GET(request: Request) {
  const guarded = await guardWithProfile(request);
  if (isDenied(guarded)) return guarded.response;
  const row = await db.userPreference.findUnique({ where: { profileId_key: { profileId: guarded.profileId, key: CHANNEL_PREFERENCE_KEY } }, select: { value: true } });
  return ok(body(parseChannel(row?.value)));
}

export async function PUT(request: Request) {
  const guarded = await guardWithProfile(request);
  if (isDenied(guarded)) return guarded.response;
  const parsed = schema.safeParse(await readJson(request));
  if (!parsed.success) return fail('INVALID_UPDATE_CHANNEL', 'O canal de atualização precisa ser estável ou beta.', 400);
  const { channel } = parsed.data;
  await db.userPreference.upsert({
    where: { profileId_key: { profileId: guarded.profileId, key: CHANNEL_PREFERENCE_KEY } },
    create: { profileId: guarded.profileId, key: CHANNEL_PREFERENCE_KEY, value: channel },
    update: { value: channel },
  });
  return ok(body(channel));
}
