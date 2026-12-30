import { describe, expect, it } from 'vitest';
import { CELEBRATION_LEVELS, DEFAULT_CELEBRATION, celebrates, firstEmoji, normalizeCelebration, withEmoji } from './celebration';
import { CELEBRATION_EMOJIS, emojiName, findEmojis } from './celebrationEmojis';
import { PREF_CELEBRATION, isAllowedPrefKey, normalizePrefValue } from './preferences';

describe('celebrations', () => {
  it('without a saved value everybody has a few emojis for every action', () => {
    for (const nothing of [undefined, null, 'x', 7, {}]) expect(normalizeCelebration(nothing)).toEqual(DEFAULT_CELEBRATION);
    expect(DEFAULT_CELEBRATION).toMatchObject({ on: true, level: 'low' });
    expect(CELEBRATION_LEVELS.low).toBe(8);
  });

  it('keeps what is valid and drops the rest', () => {
    const saved = { on: false, emojis: ['🎉', 'hello', '🎉', '🎉🎉', '<b>', 3, '👩🏽‍💻', '🇨🇴'], level: 'constructor', actions: { task: false, other: false } };
    expect(normalizeCelebration(saved)).toEqual({
      on: false,
      emojis: ['🎉', '👩🏽‍💻', '🇨🇴'],
      level: 'low',
      actions: { task: false, request: true, ticket: true, authorization: true },
    });
    expect(normalizeCelebration({ emojis: ['🎉', '🎈', '🎁', '🏆', '⭐', '🔥'] }).emojis).toHaveLength(5);
  });

  it('takes one whole emoji of what a person types', () => {
    expect(firstEmoji('hola 👩🏽‍💻🎉')).toBe('👩🏽‍💻');
    expect(firstEmoji('🇨🇴')).toBe('🇨🇴');
    expect(firstEmoji('❤️')).toBe('❤️');
    for (const text of ['', 'fiesta', '12', '#']) expect(firstEmoji(text)).toBe('');
    expect(firstEmoji(`🎉${'‍🎉'.repeat(60)}`)).toBe('');
  });

  it('changes a place without repeats and with five at most', () => {
    expect(withEmoji(['✅', '😄'], 0, '🎉')).toEqual(['🎉', '😄']);
    expect(withEmoji(['✅', '😄'], 0, '😄')).toEqual(['😄']);
    expect(withEmoji(['✅', '😄'], 4, '🎉')).toEqual(['✅', '😄', '🎉']);
    expect(withEmoji(['✅', '😄', '🎉', '🎈', '🎁'], 5, '⭐')).toHaveLength(5);
  });

  it('the general switch wins over the ones of each action', () => {
    expect(celebrates(normalizeCelebration({ on: false }), 'task')).toBe(false);
    expect(celebrates(normalizeCelebration({ actions: { task: false } }), 'task')).toBe(false);
    expect(celebrates(normalizeCelebration({ actions: { task: false } }), 'request')).toBe(true);
  });

  it('every emoji of the picker can be saved and is found without accents', () => {
    const emojis = CELEBRATION_EMOJIS.map(([emoji]) => emoji);
    expect(emojis.filter((emoji) => firstEmoji(emoji) !== emoji)).toEqual([]);
    expect(new Set(emojis).size).toBe(emojis.length);
    const names = CELEBRATION_EMOJIS.map(([, words]) => emojiName(words));
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
    expect(findEmojis('CORAZON').length).toBe(5);
    expect(findEmojis('zzz')).toEqual([]);
  });

  it('is a preference that the server normalizes', () => {
    expect(isAllowedPrefKey(PREF_CELEBRATION)).toBe(true);
    expect(JSON.parse(normalizePrefValue(PREF_CELEBRATION, { level: 'high', extra: 1 })!)).toEqual({ ...DEFAULT_CELEBRATION, level: 'high' });
    expect(normalizePrefValue(PREF_CELEBRATION, [])).toBeNull();
    const longest = { emojis: Array.from('⭐🔥🎉🎈🎁', () => '👩🏽‍❤️‍💋‍👨🏽'), level: 'normal' };
    expect(normalizePrefValue(PREF_CELEBRATION, longest)!.length).toBeLessThan(4000);
  });
});
