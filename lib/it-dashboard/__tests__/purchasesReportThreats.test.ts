import { describe, expect, it, vi } from 'vitest';
import { periodRange, purchasesCsv, summarizePurchases, type PurchaseRow } from '../purchases';
import { buildExecutiveReport } from '../executiveReport';
import { loadThreatFeed, parseKev, resetThreatCache } from '../threats';
import type { ItAssetListItem } from '../db';
import type { SoftwareItem } from '../software';

describe('purchases', () => {
  it('computes the period ranges', () => {
    expect(periodRange('year', '2026-12-10')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(periodRange('month', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(periodRange('week', '2026-12-10')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(periodRange('day', '2026-12-10')).toEqual({ from: '2026-12-10', to: '2026-12-10' });
    expect(periodRange('range', '2026-12-31', '2026-12-01')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodRange('range', '2026-12-01')).toBeNull();
    expect(periodRange('day', 'ayer')).toBeNull();
  });

  it('summarizes by source, company and type, and exports CSV', () => {
    const rows: PurchaseRow[] = [
      { source: 'hardware', id: 1, companyId: 8, company: 'GSS', type: 'Portátil', description: 'ThinkPad', provider: '', purchaseDate: '2026-12-01', quantity: 1, cost: 4000000 },
      { source: 'software', id: 2, companyId: 8, company: 'GSS', type: 'Software', description: 'Office; E3', provider: 'MS', purchaseDate: '2026-12-02', quantity: 10, cost: 1000000 },
    ];
    const s = summarizePurchases(rows);
    expect(s.total).toBe(5000000);
    expect(s.hardware).toEqual({ count: 1, total: 4000000 });
    expect(s.byCompany[0]).toEqual({ company: 'GSS', count: 2, total: 5000000 });
    expect(purchasesCsv(rows)).toContain('"Office; E3"');
  });
});

describe('executive report', () => {
  it('counts hardware by status and software state', () => {
    const asset = (status: string, type: string, cost: number) => ({ status, type, cost }) as unknown as ItAssetListItem;
    const sw = (kind: string, exp: string, licenses: number, cost: number) =>
      ({ kind, description: 'X', provider: '', licenses, cost, expirationDate: exp }) as unknown as SoftwareItem;
    const r = buildExecutiveReport({
      company: { id: 8, name: 'GSS' },
      assets: [asset('En uso', 'Portátil', 100), asset('Stock', 'Portátil', 50), asset('En préstamo', 'Monitor', 10)],
      software: [sw('software', '2020-01-01', 5, 10), sw('certificado', '', 1, 20)],
      internet: [],
      telephony: [{ label: 'Fija', provider: 'Claro', serviceType: 'fija', lines: 2, monthlyCost: 100 }],
      services: [{ label: '', name: 'Soporte', service: 'Mesa', contactName: 'Ana', phone: '1', monthlyCost: 50, endDate: '' }],
      now: new Date('2026-12-10T12:00:00Z'),
    });
    expect(r.hardware).toMatchObject({ total: 3, inUse: 1, stock: 1, onLoan: 1, investment: 160 });
    expect(r.hardware.byType[0]).toEqual({ type: 'Portátil', total: 2, inUse: 1 });
    expect(r.software).toMatchObject({ total: 2, licenses: 6, investment: 70, expired: 1 });
    expect(r.providers.monthlyCost).toBe(150);
  });
});

describe('threat feed', () => {
  const json = {
    dateReleased: '2026-12-10T15:00:00Z',
    vulnerabilities: [
      { cveID: 'CVE-2026-0001', vendorProject: 'A', product: 'B', vulnerabilityName: 'old', dateAdded: '2026-10-01', knownRansomwareCampaignUse: 'Unknown' },
      { cveID: 'CVE-2026-0002', vendorProject: 'C', product: 'D', vulnerabilityName: 'new', dateAdded: '2026-12-09', knownRansomwareCampaignUse: 'Known' },
      { cveID: 'bad', dateAdded: '2026-12-09' },
    ],
  };

  it('keeps valid entries, newest first, with counts', () => {
    const f = parseKev(json, new Date('2026-12-10T12:00:00Z'));
    expect(f.items.map((i) => i.cve)).toEqual(['CVE-2026-0002', 'CVE-2026-0001']);
    expect(f).toMatchObject({ totalCatalog: 2, last7Days: 1, ransomwareLast30Days: 1 });
    expect(f.items[0].url).toBe('https://nvd.nist.gov/vuln/detail/CVE-2026-0002');
  });

  it('caches the feed and serves the last copy when the source fails', async () => {
    resetThreatCache();
    const ok = vi.fn(async () => new Response(JSON.stringify(json), { status: 200 }));
    const first = await loadThreatFeed(ok as unknown as typeof fetch, new Date('2026-12-10T12:00:00Z'));
    expect(first.items).toHaveLength(2);
    const failing = vi.fn(async () => new Response('', { status: 503 }));
    const later = await loadThreatFeed(failing as unknown as typeof fetch, new Date('2026-12-10T13:00:00Z'));
    expect(later.items).toHaveLength(2);
    resetThreatCache();
  });
});
