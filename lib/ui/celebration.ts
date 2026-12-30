/**
 * Emoji celebrations (2026-12-30): what a person chose in «Configuración → Celebraciones». PURE.
 * Without a saved value everybody has the default. Drawing is in `celebrate.ts`.
 */
export const CELEBRATION_ACTIONS = ['task', 'request', 'ticket', 'authorization'] as const;
export type CelebrationAction = (typeof CELEBRATION_ACTIONS)[number];

/** Emojis thrown in one celebration. */
export const CELEBRATION_LEVELS = { low: 8, normal: 20, high: 40 } as const;
export type CelebrationLevel = keyof typeof CELEBRATION_LEVELS;

export const MAX_CELEBRATION_EMOJIS = 5;

export interface CelebrationPrefs {
  on: boolean;
  /** One to five, without repeats. */
  emojis: string[];
  level: CelebrationLevel;
  actions: Record<CelebrationAction, boolean>;
}

export const DEFAULT_CELEBRATION: CelebrationPrefs = {
  on: true,
  emojis: ['✅', '😄', '🤩', '👌'],
  level: 'low',
  actions: { task: true, request: true, ticket: true, authorization: true },
};

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
/** The longest emoji in use (a family with skin tones) has fewer units. */
const MAX_UNITS = 40;

/** The first emoji of a text, also one made of several characters (flags, skin tones). Empty when there is none. */
export function firstEmoji(text: string): string {
  if (!EMOJI.test(text)) return '';
  // Old browser: the server checks the value again.
  if (typeof Intl.Segmenter !== 'function') return text.length <= MAX_UNITS ? text : '';
  for (const { segment } of new Intl.Segmenter('es', { granularity: 'grapheme' }).segment(text.slice(0, 200))) {
    if (EMOJI.test(segment) && segment.length <= MAX_UNITS) return segment;
  }
  return '';
}

/** Puts an emoji in a place of the list. One that is already there does not repeat. */
export function withEmoji(emojis: string[], place: number, emoji: string): string[] {
  const next = [...emojis];
  next[Math.min(place, emojis.length)] = emoji;
  return [...new Set(next)].slice(0, MAX_CELEBRATION_EMOJIS);
}

/** Validated value; anything unknown falls back to the default of that field. */
export function normalizeCelebration(value: unknown): CelebrationPrefs {
  const v = (value && typeof value === 'object' ? value : {}) as { on?: unknown; emojis?: unknown; level?: unknown; actions?: unknown };
  const listed = Array.isArray(v.emojis) ? v.emojis.slice(0, 20) : [];
  const emojis = [...new Set(listed.filter((e): e is string => typeof e === 'string' && e !== '' && firstEmoji(e) === e))];
  const actions = (v.actions && typeof v.actions === 'object' ? v.actions : {}) as Record<string, unknown>;
  return {
    on: v.on !== false,
    emojis: emojis.length > 0 ? emojis.slice(0, MAX_CELEBRATION_EMOJIS) : [...DEFAULT_CELEBRATION.emojis],
    level: typeof v.level === 'string' && Object.hasOwn(CELEBRATION_LEVELS, v.level) ? (v.level as CelebrationLevel) : DEFAULT_CELEBRATION.level,
    actions: {
      task: actions.task !== false,
      request: actions.request !== false,
      ticket: actions.ticket !== false,
      authorization: actions.authorization !== false,
    },
  };
}

/**
 * A page that shows the emojis asks for the answer with this header. Without it the server does not read the mark,
 * so callers that never celebrate (the payments board) pay nothing. A header keeps the saved data as it was.
 */
export const CELEBRATION_HEADER = 'x-celebration';
export const ASKS_CELEBRATION = { [CELEBRATION_HEADER]: '1' } as const;
export const asksCelebration = (request: { headers: Headers }): boolean => request.headers.get(CELEBRATION_HEADER) === '1';

export const celebrates = (prefs: CelebrationPrefs, action: CelebrationAction): boolean => prefs.on && prefs.actions[action];
