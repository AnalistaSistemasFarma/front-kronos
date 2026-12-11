import { statusKey } from './aggregate';
import type { ItAssetListItem } from './db';
import { expiryState, kindLabel, softwareTotalCost, type SoftwareItem } from './software';

/**
 * Dashboard TI - «INFORME EJECUTIVO» (2026-12-10): one-company summary of
 * Hardware, Software and Proveedores. Pure part (built from the loaders).
 */

export interface ExecutiveReport {
  company: { id: number; name: string };
  generatedAt: string;
  hardware: {
    total: number;
    inUse: number;
    stock: number;
    onLoan: number;
    other: number;
    investment: number;
    byType: Array<{ type: string; total: number; inUse: number }>;
  };
  software: {
    total: number;
    byKind: Array<{ kind: string; total: number }>;
    licenses: number;
    investment: number;
    expired: number;
    expiringSoon: number;
    items: Array<{ kind: string; description: string; provider: string; licenses: number | null; expiration: string; state: string; total: number | null }>;
  };
  providers: {
    internet: Array<{ name: string; provider: string; bandwidth: string; publicIp: string }>;
    telephony: Array<{ name: string; provider: string; service: string; lines: number | null; monthlyCost: number | null }>;
    services: Array<{ name: string; service: string; contact: string; monthlyCost: number | null; endDate: string }>;
    monthlyCost: number;
  };
}

export function buildExecutiveReport(input: {
  company: { id: number; name: string };
  assets: ItAssetListItem[];
  software: SoftwareItem[];
  internet: Array<{ label: string; provider: string; bandwidth: string; publicIp: string }>;
  telephony: Array<{ label: string; provider: string; serviceType: string; lines: number | null; monthlyCost: number | null }>;
  services: Array<{ label: string; name: string; service: string; contactName: string; phone: string; monthlyCost: number | null; endDate: string }>;
  now?: Date;
}): ExecutiveReport {
  const a = input.assets;
  const inUse = a.filter((x) => statusKey(x.status) === 'inUse').length;
  const stock = a.filter((x) => statusKey(x.status) === 'stock').length;
  const onLoan = a.filter((x) => statusKey(x.status) === 'onLoan').length;
  const types = new Map<string, { total: number; inUse: number }>();
  for (const x of a) {
    const t = (x.type ?? '').trim() || 'Sin tipo';
    const g = types.get(t) ?? { total: 0, inUse: 0 };
    g.total += 1;
    if (statusKey(x.status) === 'inUse') g.inUse += 1;
    types.set(t, g);
  }

  const sw = input.software;
  const kinds = new Map<string, number>();
  for (const s of sw) kinds.set(kindLabel(s.kind) || 'Software', (kinds.get(kindLabel(s.kind) || 'Software') ?? 0) + 1);
  const stateLabel: Record<string, string> = { expired: 'Vencido', soon: 'Por vencer', ok: 'Vigente', none: 'Sin vencimiento' };

  const telMonthly = input.telephony.reduce((s, t) => s + (t.monthlyCost ?? 0), 0);
  const srvMonthly = input.services.reduce((s, t) => s + (t.monthlyCost ?? 0), 0);

  return {
    company: input.company,
    generatedAt: (input.now ?? new Date()).toISOString(),
    hardware: {
      total: a.length,
      inUse,
      stock,
      onLoan,
      other: Math.max(0, a.length - inUse - stock - onLoan),
      investment: a.reduce((s, x) => s + (x.cost == null ? 0 : Number(x.cost)), 0),
      byType: [...types.entries()].map(([type, g]) => ({ type, ...g })).sort((x, y) => y.total - x.total),
    },
    software: {
      total: sw.length,
      byKind: [...kinds.entries()].map(([kind, total]) => ({ kind, total })),
      licenses: sw.reduce((s, x) => s + (x.licenses ?? 0), 0),
      investment: sw.reduce((s, x) => s + (softwareTotalCost(x.licenses ?? 1, x.cost) ?? 0), 0),
      expired: sw.filter((x) => expiryState(x.expirationDate) === 'expired').length,
      expiringSoon: sw.filter((x) => expiryState(x.expirationDate) === 'soon').length,
      items: sw.map((x) => ({
        kind: kindLabel(x.kind) || 'Software',
        description: x.description,
        provider: x.provider,
        licenses: x.licenses,
        expiration: x.expirationDate,
        state: stateLabel[expiryState(x.expirationDate)] ?? '',
        total: softwareTotalCost(x.licenses ?? 1, x.cost),
      })),
    },
    providers: {
      internet: input.internet.map((i) => ({ name: i.label || i.provider, provider: i.provider, bandwidth: i.bandwidth, publicIp: i.publicIp })),
      telephony: input.telephony.map((t) => ({ name: t.label || t.provider, provider: t.provider, service: t.serviceType, lines: t.lines, monthlyCost: t.monthlyCost })),
      services: input.services.map((s) => ({
        name: s.label || s.name,
        service: s.service,
        contact: [s.contactName, s.phone].filter(Boolean).join(' · '),
        monthlyCost: s.monthlyCost,
        endDate: s.endDate,
      })),
      monthlyCost: telMonthly + srvMonthly,
    },
  };
}
