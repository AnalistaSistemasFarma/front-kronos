import { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';
import { cleanLabel } from './aggregate';
import { isExcludedCompany } from './constants';
import type { SoftwareCategory } from './software';
import { baselineKey, toImport, type BaselineInput, type BaselineItem, type BaselineSection } from './softwareBaseline';
import { loadSoftware } from './softwareDb';

/** Table it_software_baseline (prisma/manual/2026-12-23-it-dashboard-software-baseline.sql). */

type Row = {
  id: number;
  section: string;
  companyId: number | null;
  company: string | null;
  name: string;
  provider: string | null;
  version: string | null;
  category: string | null;
  notes: string | null;
};

/** Records of one company plus the ones for every company, or all of them when companyId is null. */
export async function listBaseline(companyId: number | null): Promise<BaselineItem[]> {
  const where = companyId == null ? Prisma.empty : Prisma.sql`WHERE b.id_company IS NULL OR b.id_company = ${companyId}`;
  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
    SELECT b.id, b.section, b.id_company AS companyId, c.company, b.name, b.provider, b.version, b.category, b.notes
    FROM it_software_baseline b
    LEFT JOIN company c ON c.id_company = b.id_company
    ${where}
    ORDER BY b.name, c.company
  `);
  return rows
    .filter((r) => r.companyId == null || !isExcludedCompany(r.company))
    .map((r) => ({
      id: Number(r.id),
      section: r.section as BaselineSection,
      companyId: r.companyId == null ? null : Number(r.companyId),
      company: r.companyId == null ? 'Todas las empresas' : cleanLabel(r.company, `Empresa ${r.companyId}`),
      name: r.name,
      provider: r.provider ?? '',
      version: r.version ?? '',
      category: (r.category ?? '') as SoftwareCategory | '',
      notes: r.notes ?? '',
    }));
}

const orNull = (v: string) => (v ? v : null);

const insert = (v: BaselineInput, user: string) => prisma.$executeRaw`
  INSERT INTO it_software_baseline
    (section, id_company, name, provider, version, category, notes, created_at, created_by, updated_at, updated_by)
  VALUES (${v.section}, ${v.companyId}, ${v.name}, ${orNull(v.provider)}, ${orNull(v.version)}, ${orNull(v.category)},
          ${orNull(v.notes)}, SYSUTCDATETIME(), ${user}, SYSUTCDATETIME(), ${user})
`;

async function isDuplicate(v: BaselineInput, exceptId: number | null): Promise<boolean> {
  const key = baselineKey(v);
  return (await listBaseline(null)).some((i) => i.id !== exceptId && baselineKey(i) === key);
}

export async function createBaseline(v: BaselineInput, user: string): Promise<'ok' | 'duplicate'> {
  if (await isDuplicate(v, null)) return 'duplicate';
  await insert(v, user);
  return 'ok';
}

export async function updateBaseline(id: number, v: BaselineInput, user: string): Promise<'ok' | 'duplicate' | 'not-found'> {
  if (await isDuplicate(v, id)) return 'duplicate';
  const n = await prisma.$executeRaw`
    UPDATE it_software_baseline SET
      section = ${v.section}, id_company = ${v.companyId}, name = ${v.name}, provider = ${orNull(v.provider)},
      version = ${orNull(v.version)}, category = ${orNull(v.category)}, notes = ${orNull(v.notes)},
      updated_at = SYSUTCDATETIME(), updated_by = ${user}
    WHERE id = ${id}
  `;
  return n > 0 ? 'ok' : 'not-found';
}

export async function deleteBaseline(id: number): Promise<boolean> {
  return (await prisma.$executeRaw`DELETE FROM it_software_baseline WHERE id = ${id}`) > 0;
}

/** Copies registered software into a section. All or nothing; repeated records are skipped. */
export async function importBaseline(section: BaselineSection, softwareIds: number[], user: string): Promise<{ imported: number; skipped: number }> {
  const [software, existing] = await Promise.all([loadSoftware(null), listBaseline(null)]);
  const wanted = new Set(softwareIds);
  const items = toImport(software.filter((s) => wanted.has(s.id)), existing, section);
  if (items.length) await prisma.$transaction(items.map((i) => insert(i, user)));
  return { imported: items.length, skipped: softwareIds.length - items.length };
}
