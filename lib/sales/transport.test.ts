import { describe, expect, it } from 'vitest';
import {
  normalizeTransport,
  toItemTransport,
  transportCounts,
  transportItemPaths,
  transportSummary,
  uniqueCodes,
  TRANSPORT_CHUNK,
  SAP_TEMPERATURE_FIELD,
  SAP_TRANSPORT_FIELD,
} from './transport';

describe('normalizeTransport', () => {
  it('accepts FRIO and SECO with or without accents and spaces', () => {
    expect(normalizeTransport('FRIO')).toBe('FRIO');
    expect(normalizeTransport(' frío ')).toBe('FRIO');
    expect(normalizeTransport('seco')).toBe('SECO');
  });
  it('returns null for empty or unknown values', () => {
    expect(normalizeTransport(null)).toBeNull();
    expect(normalizeTransport('')).toBeNull();
    expect(normalizeTransport('N/A')).toBeNull();
  });
});

describe('transportSummary', () => {
  it('returns the single type when all lines match', () => {
    expect(transportSummary(['FRIO', 'FRIO', null])).toBe('FRIO');
    expect(transportSummary(['SECO'])).toBe('SECO');
  });
  it('returns MIXTO when cold and dry lines are mixed', () => {
    expect(transportSummary(['FRIO', 'SECO'])).toBe('MIXTO');
  });
  it('returns null when no line has a type', () => {
    expect(transportSummary([null, undefined])).toBeNull();
    expect(transportSummary([])).toBeNull();
  });
  it('counts each type', () => {
    expect(transportCounts(['FRIO', 'SECO', 'SECO', null])).toEqual({ frio: 1, seco: 2 });
  });
});

describe('transportItemPaths', () => {
  it('splits codes in chunks and escapes quotes', () => {
    const codes = Array.from({ length: TRANSPORT_CHUNK + 1 }, (_, i) => `A${i}`);
    codes[0] = "O'1";
    const paths = transportItemPaths(codes);
    expect(paths).toHaveLength(2);
    expect(paths[0]).toContain("ItemCode eq 'O''1'");
    expect(paths[1]).toContain(`ItemCode eq 'A${TRANSPORT_CHUNK}'`);
  });
});

describe('uniqueCodes and toItemTransport', () => {
  it('drops empty and repeated codes', () => {
    expect(uniqueCodes([' 10003 ', '10003', '', null, '10000'])).toEqual(['10003', '10000']);
  });
  it('hides the N/A temperature', () => {
    expect(toItemTransport({ [SAP_TRANSPORT_FIELD]: 'FRIO', [SAP_TEMPERATURE_FIELD]: '2 a 8 C' })).toEqual({ transport: 'FRIO', temperature: '2 a 8 C' });
    expect(toItemTransport({ [SAP_TRANSPORT_FIELD]: null, [SAP_TEMPERATURE_FIELD]: 'N/A' })).toEqual({ transport: null, temperature: null });
  });
});
