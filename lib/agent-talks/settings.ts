import 'server-only';

/** Every setting fails closed: without it the feature is off, nobody can use it or nobody reads the texts. */

const list = (value: string | undefined): string[] => [...new Set((value ?? '').split(',').map((x) => x.trim()).filter(Boolean))];
const whole = (value: string | undefined, fallback: number, min: number, max: number): number => {
  const n = Number(value?.trim() || fallback);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

const MAX_READERS = 2;

export interface TalkSettings {
  /** Agent codes that nobody can ask. */
  protectedAgents: string[];
  /** User ids that can start a question between agents. */
  people: string[];
  /** User ids that can read the texts in the audit. */
  readers: string[];
  /** Agent codes that can hold a permission for every agent. */
  generalAgents: string[];
  textDays: number;
  cardHours: number;
  timeoutSeconds: number;
}

/** null: off. AGENT_TALKS_PROTECTED must exist, so that nobody turns the feature on and forgets the protected agents ("none" is explicit). */
export function talkSettings(env: Record<string, string | undefined> = process.env): TalkSettings | null {
  const guarded = list(env.AGENT_TALKS_PROTECTED);
  if (env.AGENT_TALKS?.trim() !== 'on' || guarded.length === 0) return null;
  const readers = list(env.AGENT_TALKS_TEXT_READERS);
  return {
    protectedAgents: guarded.filter((code) => code !== 'none').map((code) => code.toLowerCase()),
    people: list(env.AGENT_TALKS_PEOPLE),
    // Two readers at most. A longer list is a mistake, so nobody reads.
    readers: readers.length > MAX_READERS ? [] : readers,
    generalAgents: list(env.AGENT_TALKS_GENERAL).map((code) => code.toLowerCase()),
    textDays: whole(env.AGENT_TALKS_TEXT_DAYS, 90, 1, 90),
    cardHours: whole(env.AGENT_TALKS_CARD_HOURS, 24, 1, 24),
    timeoutSeconds: whole(env.AGENT_TALKS_TIMEOUT_SECONDS, 180, 30, 240),
  };
}
