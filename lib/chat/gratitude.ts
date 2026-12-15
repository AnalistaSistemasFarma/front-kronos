/**
 * GRATITUDE DETECTION (2026-12-05, Nicolás Rivera, msg 47371): when the person
 * thanks an assistant, its avatar makes a «grateful» gesture and a brief
 * burst of hearts crosses the chat. Pure code (no React, no DOM), so it is
 * unit-tested; it runs in the browser at send time.
 *
 * Heuristic, on purpose simple:
 *   - a gratitude phrase («gracias», «mil gracias», «le agradezco», «qué
 *     amable», «thanks», 🙏 ❤️ 😊…) as a WHOLE word, ignoring accents and case;
 *   - and the message is short (≤ 60 characters) or the phrase opens or closes
 *     it. A long technical message with «gracias» in the middle does not count.
 *   - «gracias a que…» / «gracias al…» means «thanks to» (a cause), not
 *     gratitude, unless it goes to a person («gracias a usted», «a todos»).
 */

/** Messages up to this length count wherever the phrase is. */
export const SHORT_MESSAGE_MAX = 60;

/** Room (in characters) left after the phrase for it to still «close» the message: «gracias, Orus». */
const CLOSING_TAIL_MAX = 20;

const PHRASES = [
  'muchisimas gracias',
  'muchas gracias',
  'mil gracias',
  'gracias',
  'te agradezco',
  'le agradezco',
  'les agradezco',
  'se lo agradezco',
  'se la agradezco',
  'muy agradecido',
  'muy agradecida',
  'que amable',
  'muy amable',
  'thank you',
  'thanks',
  'thx',
];

const EMOJIS = ['🙏', '❤️', '❤', '😊', '🥰', '🤗'];

const LETTER = '\\p{L}\\p{N}';
const WORDS = new RegExp(`(?<![${LETTER}])(?:${PHRASES.map((p) => p.replace(/ /g, '\\s+')).join('|')})(?![${LETTER}])`, 'gu');
const EMOJI = new RegExp(EMOJIS.join('|'), 'gu');

/** «gracias a/al …» followed by a person: still gratitude. */
const TO_A_PERSON = /^\s+(?:a|al)\s+(?:usted(?:es)?|ti|todos|todas|vos|ustedes|dios|la vida)(?![\p{L}\p{N}])/u;
const THANKS_TO = /^\s+(?:a|al)(?![\p{L}\p{N}])/u;

/** Lowercase, without accents (emojis untouched). */
export function normalizeForGratitude(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .normalize('NFC');
}

/** Only punctuation, spaces or emojis: «!!», «, », « 🙂». */
const FILLER = /^[\s\p{P}\p{S}\p{Extended_Pictographic}‍️]*$/u;

interface Hit {
  start: number;
  end: number;
}

function hits(text: string): Hit[] {
  const found: Hit[] = [];
  for (const m of text.matchAll(WORDS)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    // «gracias a que…», «gracias al trabajo…»: a cause, not gratitude.
    if (m[0].endsWith('gracias')) {
      const rest = text.slice(end);
      if (THANKS_TO.test(rest) && !TO_A_PERSON.test(rest)) continue;
    }
    found.push({ start, end });
  }
  for (const m of text.matchAll(EMOJI)) {
    const start = m.index ?? 0;
    found.push({ start, end: start + m[0].length });
  }
  return found;
}

/** Does this message the person is SENDING thank the assistant? */
export function isGratitudeMessage(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const text = normalizeForGratitude(raw).trim();
  if (!text) return false;
  const found = hits(text);
  if (found.length === 0) return false;
  if (text.length <= SHORT_MESSAGE_MAX) return true;
  return found.some(({ start, end }) => {
    const before = text.slice(0, start);
    const after = text.slice(end);
    const opens = FILLER.test(before) || /^[\s\p{P}]*(?:hola|ok|listo|perfecto|super|excelente|genial)?[\s\p{P}]*$/u.test(before);
    const closes = FILLER.test(after) || (after.length <= CLOSING_TAIL_MAX && !/[.?!]\s*\S/u.test(after.trim().slice(0, -1)));
    return opens || closes;
  });
}
