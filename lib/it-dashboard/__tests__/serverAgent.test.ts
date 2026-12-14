import { describe, expect, it } from 'vitest';
import { decodeDisks, encodeDisks, isValidAgentKey, validateAgentSample } from '../serverAgent';

describe('server agent', () => {
  it('accepts a sample and normalizes the host', () => {
    const r = validateAgentSample({
      host: 'srv-sap01.gss.local',
      cpuPct: 37.456,
      memUsedPct: 81,
      memTotalMb: 65536,
      uptimeHours: 120.34,
      osName: 'Microsoft Windows Server 2019 Standard',
      disks: [{ name: 'C:', sizeGb: 200, freeGb: 50 }, { name: 'bad' }],
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.host).toBe('SRV-SAP01');
      expect(r.value.cpuPct).toBe(37.46);
      expect(r.value.disks).toEqual([{ name: 'C:', sizeGb: 200, freeGb: 50 }]);
    }
  });

  it('rejects bad hosts and percentages', () => {
    expect(validateAgentSample({ host: 'a b', cpuPct: 1, memUsedPct: 1, memTotalMb: 1 }).ok).toBe(false);
    expect(validateAgentSample({ host: 'SRV', cpuPct: 140, memUsedPct: 1, memTotalMb: 1 }).ok).toBe(false);
    expect(validateAgentSample({ host: 'SRV', cpuPct: 1, memUsedPct: 1, memTotalMb: 0 }).ok).toBe(false);
  });

  it('round-trips disks', () => {
    const d = [{ name: 'C:', sizeGb: 100, freeGb: 40 }, { name: 'D:', sizeGb: 500, freeGb: 120.5 }];
    expect(decodeDisks(encodeDisks(d))).toEqual(d);
    expect(decodeDisks(null)).toEqual([]);
  });

  it('checks the key', () => {
    const key = 'k'.repeat(32);
    expect(isValidAgentKey(key, [key])).toBe(true);
    expect(isValidAgentKey('x'.repeat(32), [key])).toBe(false);
    expect(isValidAgentKey(null, [key])).toBe(false);
  });
});
