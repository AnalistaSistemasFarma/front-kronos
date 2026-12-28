import { agentKey, compareByActivity, type ChatRailItem } from './rail';

interface Candidate {
  idAgent: number;
  /** From /api/chat/access (personal-agents.ts). */
  personal?: boolean;
  sortOrder: number;
}

/** The assistant of the phone bar: the one the person chose, while they can still use it; if not, the automatic one. */
export function barAgent<T extends Candidate>(agents: readonly T[], chosenId: number, automatic: T | null): T | null {
  return agents.find((agent) => agent.idAgent === chosenId) ?? automatic;
}

/** Order of the list to choose from: the personal ones first, then by recent activity. */
export function sortBarAgentItems(items: readonly ChatRailItem[], agents: readonly Candidate[]): ChatRailItem[] {
  const personal = new Set(agents.filter((agent) => agent.personal).map((agent) => agentKey(agent.idAgent)));
  return items
    .filter((item) => item.kind === 'agent')
    .sort((a, b) => Number(personal.has(b.key)) - Number(personal.has(a.key)) || compareByActivity(a, b));
}

/**
 * The automatic assistant of the phone bar: among the personal ones, the last pinned; without pins, the one with the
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
