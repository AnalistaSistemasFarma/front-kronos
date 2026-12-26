import { agentKey } from './rail';

interface Candidate {
  idAgent: number;
  /** From /api/chat/access: the person owns it, or it is assigned only to them. */
  personal?: boolean;
  sortOrder: number;
}

/**
 * The assistant of the phone bar: among the personal ones, the last pinned; without pins, the one with the
 * most recent conversation; without conversations, the first of the catalog. None: no button.
 */
export function pickPersonalAgent<T extends Candidate>(
  agents: readonly T[],
  pins: readonly string[],
  lastMessageAt: (idAgent: number) => string | null
): T | null {
  const time = (agent: T) => Date.parse(lastMessageAt(agent.idAgent) ?? '') || 0;
  const [first] = agents
    .filter((agent) => agent.personal)
    .sort(
      (a, b) =>
        pins.indexOf(agentKey(b.idAgent)) - pins.indexOf(agentKey(a.idAgent)) ||
        time(b) - time(a) ||
        a.sortOrder - b.sortOrder
    );
  return first ?? null;
}
