/**
 * Whether a question between agents about projects is still allowed (pure: no database).
 *
 * MIRROR of lib/agent-talks (settings.ts, and routeOf in rules.ts) for the topic `projects`. The MCP
 * cannot import the app code, so lib/agent-talks/__tests__/mcp-parity.test.ts checks that both sides
 * give the same decision.
 */
export const QUESTION_TOPIC = 'projects';

export interface QuestionSettings {
  protectedAgents: string[];
  people: string[];
  openByDefault: boolean;
}

const list = (value: string | undefined): string[] => (value ?? '').split(',').map((x) => x.trim()).filter(Boolean);

/** null: the questions between agents are off on this server. Every setting fails closed. */
export function questionSettings(env: Record<string, string | undefined> = process.env): QuestionSettings | null {
  const guarded = list(env.AGENT_TALKS_PROTECTED);
  if (env.AGENT_TALKS?.trim() !== 'on' || guarded.length === 0) return null;
  return {
    protectedAgents: guarded.filter((code) => code !== 'none').map((code) => code.toLowerCase()),
    people: list(env.AGENT_TALKS_PEOPLE),
    openByDefault: env.AGENT_TALKS_DEFAULT?.trim() === 'open',
  };
}

export interface PermissionRow {
  /** null: the row for every agent. It can only close. */
  id_to: number | null;
  is_blocked: boolean | number;
  all_topics: boolean | number;
  topics_json: string;
  /** The permission has no end, or its end did not arrive. */
  is_live: boolean | number;
}

function namesProjects(json: string, company: string | null): boolean {
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return false;
    return value.some((g) => g?.topic === QUESTION_TOPIC && (g.companies === null || (company !== null && Array.isArray(g.companies) && g.companies.includes(company))));
  } catch {
    return false;
  }
}

/** `asked`: the stored route of the question. A person already authorized the questions of a card, so they only need a live permission. */
export function mayAnswerNow(rows: PermissionRow[], asked: string, company: string | null, openByDefault: boolean): boolean {
  if (rows.some((r) => Boolean(r.is_blocked))) return false;
  const pair = rows.find((r) => r.id_to !== null);
  if (!pair) return openByDefault;
  if (!pair.is_live) return false;
  return Boolean(pair.all_topics) || asked === 'card' || namesProjects(pair.topics_json, company);
}
