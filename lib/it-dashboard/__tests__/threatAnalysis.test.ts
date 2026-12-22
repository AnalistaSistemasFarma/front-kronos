import { describe, expect, it } from 'vitest';
import { analyzeThreat, type InventoryRecord } from '../threatAnalysis';
import type { ThreatItem } from '../threats';

const threat = (vendor: string, product: string, ransomware = false): ThreatItem => ({
  cve: 'CVE-2026-1000',
  vendor,
  product,
  name: '',
  description: '',
  dateAdded: '2026-12-22',
  dueDate: '',
  ransomware,
  url: '',
  requiredAction: '',
  references: [],
});

const companies = [
  { id: 1, name: 'A' },
  { id: 2, name: 'B' },
  { id: 3, name: 'C' },
];
const hw = (companyId: number, name: string, text: string, os: string, type: string): InventoryRecord => ({ source: 'hardware', companyId, name, text, os, type });
const sw = (companyId: number, name: string, text: string): InventoryRecord => ({ source: 'software', companyId, name, text });

const levels = (t: ThreatItem, records: InventoryRecord[]) =>
  Object.fromEntries(analyzeThreat(t, companies, records).companies.map((c) => [c.company, c.level]));

describe('threat analysis', () => {
  it('matches the product, asks to verify unknown phones and never calls an empty company safe', () => {
    const records = [hw(1, 'Celular gerencia', 'iPhone 13', 'N/A', 'CELULARES'), hw(2, 'Celular ventas', 'Modelo X', 'N/A', 'CELULARES')];
    expect(levels(threat('Apple', 'iOS and iPadOS'), records)).toEqual({ A: 'possible', B: 'verify', C: 'no-data' });
  });

  it('does not flag an Android phone for an iOS alert', () => {
    expect(levels(threat('Apple', 'iOS and iPadOS'), [hw(1, 'Celular', 'Samsung A54', '', 'CELULARES')]).A).toBe('none');
  });

  it('flags Windows computers for Windows, not for other Microsoft products', () => {
    const records = [hw(1, 'PC 1', 'ThinkPad', 'Microsoft Windows 11 Pro', 'COMPUTADORES')];
    expect(levels(threat('Microsoft', 'Windows'), records).A).toBe('possible');
    expect(levels(threat('Microsoft', 'SharePoint Server'), records).A).toBe('none');
  });

  it('uses the vendor alone only as something to verify', () => {
    const records = [sw(1, 'Licencia ServiceNow', 'ServiceNow'), sw(2, 'MiCollab', 'Mitel')];
    expect(levels(threat('ServiceNow', 'ServiceNow AI Platform'), records).A).toBe('verify');
    expect(levels(threat('Mitel', 'MiCollab'), records)).toMatchObject({ A: 'none', B: 'possible' });
  });

  it('sorts affected companies first and adds the backup action for ransomware', () => {
    const r = analyzeThreat(threat('Mitel', 'MiCollab', true), companies, [sw(2, 'MiCollab', 'Mitel'), sw(1, 'Office', 'Microsoft')]);
    expect(r.companies[0].company).toBe('B');
    expect(r.companies[0].actions.some((a) => a.includes('respaldo'))).toBe(true);
  });

  it('counts computers without operating system', () => {
    const r = analyzeThreat(threat('Mitel', 'MiCollab'), companies, [hw(1, 'PC', '', 'N/A', 'COMPUTADORES')]);
    expect(r.companies.find((c) => c.company === 'A')?.missingOs).toBe(1);
  });
});
