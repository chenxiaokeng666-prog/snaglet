import { Users } from '@snaglet/db/tables/users';
import { getCurrentActor } from '@server/realtime/actorContext';

/**
 * The local user a UI request acts as: the request's user actor, else the
 * active user, else the local user (created on first use).
 */
export async function localUserId(): Promise<string> {
  const actor = getCurrentActor();
  if (actor?.actorKind === 'user') return actor.actorId;
  const active = await Users.getActiveUser();
  return active?.id ?? (await Users.getOrCreateLocalUser()).id;
}
