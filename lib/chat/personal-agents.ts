import 'server-only';
import { readAgentOwnerIds } from '../avatar/responsables';
import { readAgentsAssignedOnlyTo } from '../avatar/service';

/**
 * Assistants that belong to this person, with the rule the settings already use for their avatar
 * (lib/avatar/service.ts): its owner in the agent profile, or the only person it is assigned to. Without any of
 * those, the only assistant the person can use, although others share it. Being an administrator does not count.
 *
 * `agentIds` are the ones the person can use now (getChatAccess), so an inactive or hidden one is never returned.
 *
 * It only decides a shortcut of the phone bar, so a failure means «none» and never blocks the chat. Kept for
 * a few minutes: /api/chat/access runs often and an assignment rarely changes.
 */
export const PERSONAL_AGENTS_CACHE_MS = 5 * 60_000;

const cache = new Map<string, { at: number; key: string; promise: Promise<Set<number>> }>();

export function readPersonalAgentIds(email: string, agentIds: number[]): Promise<Set<number>> {
  const mail = email.trim().toLowerCase();
  if (!mail || agentIds.length === 0) return Promise.resolve(new Set());
  const key = [...agentIds].sort((a, b) => a - b).join(',');
  const entry = cache.get(mail);
  if (entry && entry.key === key && Date.now() - entry.at < PERSONAL_AGENTS_CACHE_MS) return entry.promise;

  const promise = Promise.all([readAgentOwnerIds(email, agentIds), readAgentsAssignedOnlyTo(email, agentIds)])
    .then(([owned, assigned]) => new Set([...owned, ...assigned]))
    .catch((error) => {
      cache.delete(mail);
      console.error('Error reading the personal agents:', error);
      return new Set<number>();
    })
    .then((ids) => (ids.size === 0 && agentIds.length === 1 ? new Set(agentIds) : ids));
  cache.set(mail, { at: Date.now(), key, promise });
  return promise;
}
