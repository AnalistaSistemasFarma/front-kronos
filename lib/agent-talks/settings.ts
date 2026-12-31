import 'server-only';

/** Every setting fails closed: without it the feature is off, nobody can use it or nobody reads the texts. */

const list = (value: string | undefined): string[] => [...new Set((value ?? '').split(',').map((x) => x.trim()).filter(Boolean))];
const whole = (value: string | undefined, fallback: number, min: number, max: number): number => {
  const n = Number(value?.trim() || fallback);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

/** "agent:user1,user2;other:user3" → the people of each agent. For the reports, "from>to:user1" is one directed pair and "to:user1" is every sender. */
function peopleByAgent(value: string | undefined): Record<string, string[]> {
  const pairs = (value ?? '').split(';').map((part) => part.split(':')).filter((part) => part.length === 2)
    .map(([code, people]) => [code.replace(/\s+/g, '').toLowerCase(), list(people)] as const).filter(([code, people]) => code && people.length > 0);
  return Object.fromEntries(pairs);
}

const MAX_READERS = 2;
const MAX_EDITORS = 2;

/** The operators of each agent: "agent:user1,user2;other:user3". A badly written entry gives nobody for its agent. More than two people in all the entries give nobody for every agent. */
function readersByAgent(value: string | undefined): Record<string, string[]> {
  const found = new Map<string, string[]>();
  const wrong = new Set<string>();
  for (const part of (value ?? '').split(';').map((x) => x.trim()).filter(Boolean)) {
    const [head, ...rest] = part.split(':');
    const code = head.trim().toLowerCase();
    const people = (rest[0] ?? '').split(',').map((x) => x.trim());
    if (rest.length !== 1 || people.some((id) => id === '' || /\s/.test(id))) wrong.add(code);
    found.set(code, [...new Set([...(found.get(code) ?? []), ...people])]);
  }
  if (new Set([...found.values()].flat().filter(Boolean)).size > MAX_READERS) return {};
  return Object.fromEntries([...found].filter(([code]) => !wrong.has(code)));
}

export interface TalkSettings {
  /** Agent codes that nobody can ask. */
  protectedAgents: string[];
  /** true: a pair of agents without a stored permission may talk. false: only a stored permission opens a pair. */
  openByDefault: boolean;
  /** User ids that can start a question between agents. */
  people: string[];
  /** User ids that can read the texts in the audit. */
  readers: string[];
  /** User ids that can change the hierarchy, the lines and the permissions. */
  editors: string[];
  textDays: number;
  timeoutSeconds: number;
  /** Questions for one message of a person when the agent that answers has a line for all the topics. */
  generalPerMessage: number;
  /** Agents that receive reports, and the user ids that can send them. An agent outside this list receives none. */
  reports: Record<string, string[]>;
  /** The people that get the reports of an agent, two at most in total. For an agent outside this list, nobody. */
  reportReaders: Record<string, string[]>;
  /** For each person and day. */
  reportsPerDay: number;
  reportLength: number;
  /** Hour of Bogota of the summary of the reports that are not urgent. */
  reportHour: number;
  /** false: only an urgent report sends a push to the phone. */
  pushEveryReport: boolean;
  /** true: the operator reads one line when the agent answers a question that was already authorized. */
  tellAnswers: boolean;
}

const peopleOf = (all: Record<string, string[]>, key: string) => (Object.hasOwn(all, key) ? all[key] : []);
/** Who can report from one agent to another one. */
export const reportersFor = (s: TalkSettings, from: string, to: string) => [...peopleOf(s.reports, to.toLowerCase()), ...peopleOf(s.reports, `${from}>${to}`.toLowerCase())];
/** The codes of the agents that receive reports. */
export const receivers = (s: TalkSettings) => [...new Set(Object.keys(s.reports).map((key) => key.slice(key.indexOf('>') + 1)))];
export const readersOf = (s: TalkSettings, to: string) => peopleOf(s.reportReaders, to.toLowerCase());
/** The chat of this person can have a notice or the state of a report. Only then the browser asks for them. */
export const followsReports = (s: TalkSettings | null, person: string) =>
  s !== null && (s.tellAnswers || [...Object.values(s.reports), ...Object.values(s.reportReaders)].some((people) => people.includes(person)));

/** null: off. AGENT_TALKS_PROTECTED must exist, so that nobody turns the feature on and forgets the protected agents ("none" is explicit). */
export function talkSettings(env: Record<string, string | undefined> = process.env): TalkSettings | null {
  const guarded = list(env.AGENT_TALKS_PROTECTED);
  if (env.AGENT_TALKS?.trim() !== 'on' || guarded.length === 0) return null;
  const readers = list(env.AGENT_TALKS_TEXT_READERS);
  const editors = list(env.AGENT_TALKS_EDITORS);
  return {
    protectedAgents: guarded.filter((code) => code !== 'none').map((code) => code.toLowerCase()),
    openByDefault: env.AGENT_TALKS_DEFAULT?.trim() === 'open',
    people: list(env.AGENT_TALKS_PEOPLE),
    // Two readers at most. A longer list is a mistake, so nobody reads.
    readers: readers.length > MAX_READERS ? [] : readers,
    // The same rule for the people that configure: a missing or a longer list closes the changes.
    editors: editors.length > MAX_EDITORS ? [] : editors,
    textDays: whole(env.AGENT_TALKS_TEXT_DAYS, 90, 1, 90),
    timeoutSeconds: whole(env.AGENT_TALKS_TIMEOUT_SECONDS, 180, 30, 240),
    generalPerMessage: whole(env.AGENT_TALKS_GENERAL_PER_MESSAGE, 10, 3, 20),
    reports: peopleByAgent(env.AGENT_TALKS_REPORTS),
    reportReaders: readersByAgent(env.AGENT_TALKS_REPORT_READERS),
    reportsPerDay: whole(env.AGENT_TALKS_REPORTS_PER_DAY, 10, 1, 50),
    reportLength: whole(env.AGENT_TALKS_REPORT_LENGTH, 2000, 100, 4000),
    reportHour: whole(env.AGENT_TALKS_REPORT_HOUR, 17, 0, 23),
    pushEveryReport: env.AGENT_TALKS_REPORT_PUSH?.trim() === 'all',
    tellAnswers: env.AGENT_TALKS_ANSWERED_NOTICE?.trim() === 'on',
  };
}
