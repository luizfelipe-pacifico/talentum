import packageJson from '../../../../package.json';
import { db } from '@/server/db';
import { ok, requireActionCode } from '@/server/http';
import { getLocalProfileId } from '@/server/profile';
import { CHANNEL_PREFERENCE_KEY, checkForUpdate, isPostponed, parseChannel, POSTPONE_PREFERENCE_KEY } from '@/server/updates';

/* Aviso de nova versão (docs/PRODUCT.md).

   Devolve a versão em execução, o canal escolhido (estável por padrão) e,
   quando existe, a release mais nova desse canal no repositório oficial, com
   notas já sanitizadas. `notify` diz se a interface deve abrir o aviso agora:
   falso quando a pessoa adiou esta mesma versão há menos de 24 horas. Não exige
   perfil: o aviso vale antes do primeiro acesso, e sem perfil não há canal nem
   adiamento guardados. */

export async function GET(request: Request) {
  const denied = requireActionCode(request);
  if (denied) return denied;

  const profileId = await getLocalProfileId();
  const preferences = profileId
    ? await db.userPreference.findMany({
        where: { profileId, key: { in: [CHANNEL_PREFERENCE_KEY, POSTPONE_PREFERENCE_KEY] } },
        select: { key: true, value: true },
      })
    : [];
  const preference = (key: string) => preferences.find((row) => row.key === key)?.value;
  const channel = parseChannel(preference(CHANNEL_PREFERENCE_KEY));

  // `TALENTUM_UPDATE_CHECK=off` desliga a consulta (testes, uso sem rede).
  if (process.env.TALENTUM_UPDATE_CHECK === 'off') return ok({ status: 'unavailable', currentVersion: packageJson.version, channel, notify: false });
  const result = await checkForUpdate({ fetchImpl: fetch, currentVersion: packageJson.version, target: { platform: process.platform, arch: process.arch }, channel });
  if (result.status !== 'update-available') return ok({ ...result, notify: false });
  return ok({ ...result, notify: !isPostponed(preference(POSTPONE_PREFERENCE_KEY), result.release.version, Date.now()) });
}
