import { describe, expect, it } from 'vitest';
import {
  PREF_BAR_AGENT,
  PREF_COMPANY_COLORS,
  PREF_CURSOR,
  PREF_REQUEST_INDICATORS,
  isAllowedPrefKey,
  normalizeBarAgentPref,
  normalizeIndicatorPrefs,
  normalizePrefValue,
  parsePrefValue,
  widthsKey,
} from './preferences';

describe('preferencias de interfaz', () => {
  it('solo acepta claves conocidas', () => {
    expect(isAllowedPrefKey(PREF_COMPANY_COLORS)).toBe(true);
    expect(isAllowedPrefKey(widthsKey('mis-solicitudes'))).toBe(true);
    expect(isAllowedPrefKey('cualquier.cosa')).toBe(false);
  });
  it('anchos: números acotados y nombres de columna seguros', () => {
    expect(normalizePrefValue(widthsKey('x'), { asunto: 5000, id: 10, 'mal nombre': 100 })).toBe('{"asunto":1200,"id":60}');
  });
  it('colores: booleano', () => {
    expect(normalizePrefValue(PREF_COMPANY_COLORS, true)).toBe('true');
    expect(normalizePrefValue(PREF_COMPANY_COLORS, 'x')).toBe('false');
  });
  it('indicator cards: only known cards, no duplicates, boolean hidden flag', () => {
    expect(isAllowedPrefKey(PREF_REQUEST_INDICATORS)).toBe(true);
    const raw = normalizePrefValue(PREF_REQUEST_INDICATORS, {
      slaHidden: 'yes',
      hiddenCards: ['sla.no_sla', 'sla.no_sla', 'status.done', 'drop table', 42],
      extra: 1,
    });
    expect(raw).toBe('{"slaHidden":false,"hiddenCards":["sla.no_sla","status.done"]}');
    expect(normalizeIndicatorPrefs(parsePrefValue(PREF_REQUEST_INDICATORS, raw!))).toEqual({
      slaHidden: false,
      hiddenCards: ['sla.no_sla', 'status.done'],
    });
    expect(normalizePrefValue(PREF_REQUEST_INDICATORS, [1])).toBeNull();
    expect(normalizeIndicatorPrefs(undefined)).toEqual({ slaHidden: false, hiddenCards: [] });
    expect(normalizeIndicatorPrefs({ slaHidden: true }).slaHidden).toBe(true);
  });
});

import { requestSortKey } from './preferences';
describe('requests.sort.* (Vencimiento sort per list)', () => {
  it('accepts only the known lists and values', () => {
    expect(isAllowedPrefKey(requestSortKey('assigned'))).toBe(true);
    expect(isAllowedPrefKey(requestSortKey('general'))).toBe(true);
    expect(isAllowedPrefKey('requests.sort.other')).toBe(false);
    expect(normalizePrefValue('requests.sort.assigned', 'due_asc')).toBe('"due_asc"');
    expect(normalizePrefValue('requests.sort.general', 'none')).toBe('"none"');
    expect(normalizePrefValue('requests.sort.general', 'drop table')).toBeNull();
    expect(normalizePrefValue('requests.sort.general', { a: 1 })).toBeNull();
    expect(parsePrefValue('requests.sort.general', '"due_desc"')).toBe('due_desc');
  });
});

describe('assistant of the phone bar', () => {
  it('stores the chosen id and the hint; anything else is automatic', () => {
    expect(isAllowedPrefKey(PREF_BAR_AGENT)).toBe(true);
    expect(normalizePrefValue(PREF_BAR_AGENT, { agent: 7, hintSeen: true, other: 'x' })).toBe('{"agent":7,"hintSeen":true}');
    expect(normalizePrefValue(PREF_BAR_AGENT, { agent: '7' })).toBe('{"agent":0,"hintSeen":false}');
    expect(normalizePrefValue(PREF_BAR_AGENT, 7)).toBeNull();
    for (const bad of [null, undefined, 'x', { agent: -1 }, { agent: 1.5 }, { agent: 1e12 }]) {
      expect(normalizeBarAgentPref(bad)).toEqual({ agent: 0, hintSeen: false });
    }
  });
});

describe('cursor', () => {
  it('stores only a known drawing and size', () => {
    expect(isAllowedPrefKey(PREF_CURSOR)).toBe(true);
    expect(normalizePrefValue(PREF_CURSOR, { set: 'ink', size: 'large', other: 'x' })).toBe('{"set":"ink","size":"large"}');
    expect(normalizePrefValue(PREF_CURSOR, { set: 'url(x)', size: 9 })).toBe('{"set":"original","size":"normal"}');
    for (const bad of [null, 'ink', ['ink']]) expect(normalizePrefValue(PREF_CURSOR, bad)).toBeNull();
  });
});
