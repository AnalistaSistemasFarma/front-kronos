import { prisma } from '../prisma';
import { cleanLabel } from './aggregate';
import { hasSoftwareType, type SoftwareTarget } from './assetSoftware';
import { IT_DASHBOARD_FULL_LIMIT } from './constants';
import { loadItAssetList } from './db';
import type { SoftwareCategory } from './software';
import { baselineKey, toImport, type BaselineInput, type BaselineItem, type BaselineSection } from './softwareBaseline';
import { loadSoftware } from './softwareDb';

/** Table it_asset_software (prisma/manual/2026-12-23-it-dashboard-asset-software.sql). Records have no company: the asset has it. */

type Row = {
  id: number;
  section: string;
  name: string;
  provider: string | null;
  version: string | null;
  category: string | null;
  notes: string | null;
};

export async function listAssetSoftware(assetId: number): Promise<BaselineItem[]> {
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT id, section, name, provider, version, category, notes
    FROM it_asset_software WHERE id_asset = ${assetId} ORDER BY name
  `;
  return rows.map((r) => ({
    id: Number(r.id),
    section: r.section as BaselineSection,
    companyId: null,
    company: '',
    name: r.name,
    provider: r.provider ?? '',
    version: r.version ?? '',
    category: (r.category ?? '') as SoftwareCategory | '',
    notes: r.notes ?? '',
  }));
}

const orNull = (v: string) => (v ? v : null);

const insert = (assetId: number, v: BaselineInput, user: string) => prisma.$executeRaw`
  INSERT INTO it_asset_software
    (id_asset, section, name, provider, version, category, notes, created_at, created_by, updated_at, updated_by)
  VALUES (${assetId}, ${v.section}, ${v.name}, ${orNull(v.provider)}, ${orNull(v.version)}, ${orNull(v.category)},
          ${orNull(v.notes)}, SYSUTCDATETIME(), ${user}, SYSUTCDATETIME(), ${user})
`;

async function isDuplicate(assetId: number, v: BaselineInput, exceptId: number | null): Promise<boolean> {
  const key = baselineKey(v);
  return (await listAssetSoftware(assetId)).some((i) => i.id !== exceptId && baselineKey(i) === key);
}

export async function createAssetSoftware(assetId: number, v: BaselineInput, user: string): Promise<'ok' | 'duplicate'> {
  if (await isDuplicate(assetId, v, null)) return 'duplicate';
  await insert(assetId, v, user);
  return 'ok';
}

export async function updateAssetSoftware(assetId: number, id: number, v: BaselineInput, user: string): Promise<'ok' | 'duplicate' | 'not-found'> {
  if (await isDuplicate(assetId, v, id)) return 'duplicate';
  const n = await prisma.$executeRaw`
    UPDATE it_asset_software SET
      section = ${v.section}, name = ${v.name}, provider = ${orNull(v.provider)}, version = ${orNull(v.version)},
      category = ${orNull(v.category)}, notes = ${orNull(v.notes)}, updated_at = SYSUTCDATETIME(), updated_by = ${user}
    WHERE id = ${id} AND id_asset = ${assetId}
  `;
  return n > 0 ? 'ok' : 'not-found';
}

export async function deleteAssetSoftware(assetId: number, id: number): Promise<boolean> {
  return (await prisma.$executeRaw`DELETE FROM it_asset_software WHERE id = ${id} AND id_asset = ${assetId}`) > 0;
}

/** Copies software registered for any company into a section of the asset; repeated names are skipped. */
export async function importAssetSoftware(
  assetId: number,
  section: BaselineSection,
  softwareIds: number[],
  user: string
): Promise<{ imported: number; skipped: number }> {
  const [software, existing] = await Promise.all([loadSoftware(null), listAssetSoftware(assetId)]);
  const wanted = new Set(softwareIds);
  const source = software.filter((s) => wanted.has(s.id)).map((s) => ({ ...s, companyId: null }));
  const items = toImport(source, existing, section);
  if (items.length) await prisma.$transaction(items.map((i) => insert(assetId, i, user)));
  return { imported: items.length, skipped: softwareIds.length - items.length };
}

/** Servers and computers of the allowed companies, without the retired ones. */
export async function listSoftwareTargets(exceptId: number): Promise<SoftwareTarget[]> {
  const assets = await loadItAssetList({ companyId: null, typeId: null, includeRetired: false, limit: IT_DASHBOARD_FULL_LIMIT });
  return assets
    .filter((a) => Number(a.id) !== exceptId && hasSoftwareType(a.type))
    .map((a) => ({
      id: Number(a.id),
      name: cleanLabel(a.name, ''),
      label: cleanLabel(a.label, ''),
      serial: cleanLabel(a.serial, ''),
      user: cleanLabel(a.user, ''),
      company: cleanLabel(a.company, 'Sin empresa'),
      category: cleanLabel(a.subtype, '') || cleanLabel(a.type, ''),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

/**
 * Copies software of an asset to others in one statement: all or nothing. What a target
 * already has in the same section is left as it is. Ids that are not valid targets are ignored.
 */
export async function duplicateAssetSoftware(
  assetId: number,
  itemIds: number[],
  assetIds: number[],
  user: string
): Promise<{ copied: number; assets: number }> {
  const allowed = new Set((await listSoftwareTargets(assetId)).map((t) => t.id));
  const targets = assetIds.filter((id) => allowed.has(id));
  if (!targets.length) return { copied: 0, assets: 0 };
  const copied = await prisma.$executeRaw`
    INSERT INTO it_asset_software
      (id_asset, section, name, provider, version, category, notes, created_at, created_by, updated_at, updated_by)
    SELECT t.id, s.section, s.name, s.provider, s.version, s.category, s.notes, SYSUTCDATETIME(), ${user}, SYSUTCDATETIME(), ${user}
    FROM it_asset_software s
    CROSS JOIN (SELECT CAST(value AS int) AS id FROM OPENJSON(${JSON.stringify(targets)})) t
    WHERE s.id_asset = ${assetId}
      AND s.id IN (SELECT CAST(value AS int) FROM OPENJSON(${JSON.stringify(itemIds)}))
      AND NOT EXISTS (SELECT 1 FROM it_asset_software x WHERE x.id_asset = t.id AND x.section = s.section AND x.name = s.name)
  `;
  return { copied, assets: targets.length };
}
