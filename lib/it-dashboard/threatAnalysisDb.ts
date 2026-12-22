import { prisma } from '../prisma';
import { loadItAssetList } from './db';
import { loadAllowedCompanies, loadInternet } from './internetDb';
import { nocOverview } from './nocDb';
import { loadServiceProviders } from './serviceProviderDb';
import { loadSoftware } from './softwareDb';
import { loadTelephony } from './telephonyDb';
import { analyzeThreat, type InventoryRecord, type ThreatAnalysis } from './threatAnalysis';
import type { ThreatItem } from './threats';

const join = (...parts: Array<string | null | undefined>) => parts.map((p) => (p ?? '').trim()).filter(Boolean).join(' ');

/** Everything registered in the dashboard (retired assets excluded), as plain records. */
async function loadInventory(): Promise<InventoryRecord[]> {
  const [assets, software, internet, telephony, services, monitored, network] = await Promise.all([
    loadItAssetList({ companyId: null, typeId: null, includeRetired: false }),
    loadSoftware(null),
    loadInternet(null),
    loadTelephony(null),
    loadServiceProviders(null),
    nocOverview(null),
    prisma.$queryRaw<Array<{ id: number; hostname: string | null; ilo: string | null; notes: string | null }>>`
      SELECT id_asset AS id, hostname, ilo, notes FROM asset_server_network
    `,
  ]);
  const byAsset = new Map(network.map((n) => [Number(n.id), n]));
  return [
    ...assets.map((a): InventoryRecord => {
      const net = byAsset.get(Number(a.id));
      return {
        source: 'hardware',
        companyId: Number(a.companyId ?? 0),
        name: join(a.name, a.label ? `(${a.label})` : '') || `Activo ${a.id}`,
        text: join(a.model, net?.hostname, net?.ilo ? 'iLO' : '', net?.notes),
        os: a.os ?? '',
        type: join(a.type, a.subtype),
      };
    }),
    ...software.map((s): InventoryRecord => ({ source: 'software', companyId: s.companyId, name: s.description, text: s.provider, version: s.version })),
    ...internet.map((i): InventoryRecord => ({
      source: 'internet',
      companyId: i.companyId,
      name: i.label || i.provider || 'Internet',
      text: join(i.provider, i.deviceBrand, i.deviceReference, i.notes),
    })),
    ...telephony.map((t): InventoryRecord => ({ source: 'telephony', companyId: t.companyId, name: t.label || t.provider || 'Telefonía', text: join(t.provider, t.plan, t.notes) })),
    ...services.map((s): InventoryRecord => ({ source: 'service', companyId: s.companyId, name: s.label || s.name, text: join(s.name, s.service, s.notes) })),
    ...monitored.map((m): InventoryRecord => ({ source: 'monitoring', companyId: m.companyId, name: m.name, text: '' })),
  ];
}

export async function loadThreatAnalysis(threat: ThreatItem): Promise<ThreatAnalysis> {
  const [companies, records] = await Promise.all([loadAllowedCompanies(), loadInventory()]);
  // Assets without a company are reported too, so nothing registered is left out.
  const all = records.some((r) => r.companyId === 0) ? [...companies, { id: 0, name: 'Sin empresa asignada' }] : companies;
  return analyzeThreat(threat, all, records);
}
