import { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';
import { cleanLabel } from './aggregate';
import { isExcludedCompany } from './constants';
import {
  parseEmailList,
  type LicenseType,
  type SoftwareCategory,
  type SoftwareInput,
  type SoftwareItem,
  type SoftwareKind,
} from './software';

/**
 * Software, certificates and domains per company (table it_software, see
 * prisma/manual/2026-11-27-it-dashboard-software.sql and later scripts).
 * Excluded companies are left out.
 */

type Row = {
  id: number;
  companyId: number;
  company: string | null;
  kind: string;
  description: string;
  provider: string | null;
  purchaseDate: Date | null;
  expirationDate: Date | null;
  licenses: number | null;
  assignedTo: string | null;
  cost: number | null;
  licenseType: string | null;
  updatedAt: Date | null;
  updatedBy: string | null;
  notifyEmails: string | null;
  noticeSentAt: Date | null;
  platformEmail: string | null;
  category: string | null;
  providerUrl: string | null;
  version: string | null;
  lastUpdateDate: Date | null;
  areaId: number | null;
  area: string | null;
  generationDate: Date | null;
  generationMonths: number | null;
};

const day = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : '');

function toItem(r: Row): SoftwareItem {
  return {
    id: Number(r.id),
    companyId: Number(r.companyId),
    company: cleanLabel(r.company, `Empresa ${r.companyId}`),
    kind: r.kind as SoftwareKind,
    description: r.description ?? '',
    provider: r.provider ?? '',
    purchaseDate: day(r.purchaseDate),
    expirationDate: day(r.expirationDate),
    licenses: r.licenses == null ? null : Number(r.licenses),
    assignedTo: r.assignedTo ?? '',
    cost: r.cost == null ? null : Number(r.cost),
    licenseType: (r.licenseType ?? '') as LicenseType | '',
    updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
    updatedBy: r.updatedBy ?? null,
    notifyEmails: parseEmailList(r.notifyEmails ?? ''),
    noticeSentAt: r.noticeSentAt ? new Date(r.noticeSentAt).toISOString() : null,
    platformEmail: r.platformEmail ?? '',
    category: (r.category ?? '') as SoftwareCategory | '',
    providerUrl: r.providerUrl ?? '',
    version: r.version ?? '',
    lastUpdateDate: day(r.lastUpdateDate),
    areaId: r.areaId == null ? null : Number(r.areaId),
    area: cleanLabel(r.area, ''),
    generationDate: day(r.generationDate),
    generationMonths: r.generationMonths == null ? null : Number(r.generationMonths),
  };
}

const joinEmails = (list: string[]) => (list.length ? list.join(', ') : null);

const SELECT = Prisma.sql`
  SELECT
    s.id, s.id_company AS companyId, c.company, s.kind, s.description, s.provider,
    s.purchase_date AS purchaseDate, s.expiration_date AS expirationDate, s.licenses,
    s.assigned_to AS assignedTo, CAST(s.cost AS float) AS cost, s.license_type AS licenseType,
    s.updated_at AS updatedAt, s.updated_by AS updatedBy,
    s.notify_emails AS notifyEmails, s.notice_sent_at AS noticeSentAt, s.platform_email AS platformEmail,
    s.category, s.provider_url AS providerUrl, s.version, s.last_update_date AS lastUpdateDate,
    s.id_department AS areaId, d.department AS area,
    s.generation_date AS generationDate, s.generation_months AS generationMonths
  FROM it_software s
  LEFT JOIN company c ON c.id_company = s.id_company
  LEFT JOIN department d ON d.id_department = s.id_department`;

/** Software of one company (or every allowed company when companyId is null), by expiration date. */
export async function loadSoftware(companyId: number | null): Promise<SoftwareItem[]> {
  const where = companyId == null ? Prisma.empty : Prisma.sql`WHERE s.id_company = ${companyId}`;
  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
    ${SELECT}
    ${where}
    ORDER BY CASE WHEN s.expiration_date IS NULL THEN 1 ELSE 0 END, s.expiration_date, s.description
  `);
  return rows.filter((r) => !isExcludedCompany(r.company)).map(toItem);
}

export async function loadSoftwareById(id: number): Promise<SoftwareItem | null> {
  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`${SELECT} WHERE s.id = ${id}`);
  return rows[0] ? toItem(rows[0]) : null;
}

/** Areas for the software form: the departments used by help desk tickets. */
export async function loadAreas(): Promise<Array<{ id: number; name: string }>> {
  const rows = await prisma.$queryRaw<Array<{ id: number; name: string | null }>>`
    SELECT id_department AS id, department AS name FROM department ORDER BY department
  `;
  return rows.map((r) => ({ id: Number(r.id), name: cleanLabel(r.name, `Área ${r.id}`) }));
}

const orNull = (v: string) => (v ? v : null);

/**
 * Date parameter that is safe when empty (2026-12-21). A JS null is sent to SQL Server as an
 * INT parameter, and INT cannot go into a date column («Operand type clash: int is
 * incompatible with date»). The value always travels as text and NULLIF turns '' into NULL.
 */
const sqlDate = (v: string | null | undefined) => Prisma.sql`TRY_CONVERT(date, NULLIF(${v ?? ''}, N''))`;

export async function createSoftware(input: SoftwareInput, user: string): Promise<SoftwareItem | null> {
  // OUTPUT ... INTO a table variable: a plain OUTPUT clause fails when the table has a trigger
  // (SQL Server error 334), which is a difference production can have (2026-12-18).
  const rows = await prisma.$queryRaw<Array<{ id: number }>>`
    SET NOCOUNT ON;
    DECLARE @ids TABLE (id int);
    INSERT INTO it_software
      (id_company, kind, description, provider, purchase_date, expiration_date, licenses,
       assigned_to, cost, license_type, notify_emails, platform_email,
       category, provider_url, version, last_update_date, id_department,
       generation_date, generation_months,
       created_at, created_by, updated_at, updated_by)
    OUTPUT INSERTED.id INTO @ids
    VALUES (${input.companyId}, ${input.kind}, ${input.description}, ${orNull(input.provider)},
            ${sqlDate(input.purchaseDate)}, ${sqlDate(input.expirationDate)}, ${input.licenses},
            ${orNull(input.assignedTo)}, ${input.cost}, ${orNull(input.licenseType)},
            ${joinEmails(input.notifyEmails)}, ${orNull(input.platformEmail)},
            ${orNull(input.category)}, ${orNull(input.providerUrl)}, ${orNull(input.version)},
            ${sqlDate(input.lastUpdateDate)}, ${input.areaId},
            ${sqlDate(input.generationDate)}, ${input.generationMonths},
            SYSUTCDATETIME(), ${user}, SYSUTCDATETIME(), ${user});
    SELECT id FROM @ids;
  `;
  return rows[0] ? loadSoftwareById(Number(rows[0].id)) : null;
}

/**
 * Deletes a software / certificate / domain record and what hangs from it:
 * update history, manuals, change-control links and its topology node (the
 * node's children move up to its parent). One transaction (2026-12-18).
 */
export async function deleteSoftware(id: number): Promise<boolean> {
  const [, , , , , deleted] = await prisma.$transaction([
    prisma.$executeRaw`DELETE FROM it_software_update WHERE id_software = ${id}`,
    prisma.$executeRaw`DELETE FROM it_knowledge_file WHERE target_type = N'software' AND target_id = ${id}`,
    prisma.$executeRaw`DELETE FROM it_change_request_link WHERE target_type = N'software' AND target_id = ${id}`,
    prisma.$executeRaw`
      UPDATE c SET parent_id = n.parent_id
      FROM it_topology_node c JOIN it_topology_node n ON n.id = c.parent_id
      WHERE n.node_kind = N'software' AND n.ref_id = ${id}`,
    prisma.$executeRaw`DELETE FROM it_topology_node WHERE node_kind = N'software' AND ref_id = ${id}`,
    prisma.$executeRaw`DELETE FROM it_software WHERE id = ${id}`,
  ]);
  return deleted > 0;
}

export async function updateSoftware(id: number, input: SoftwareInput, user: string): Promise<SoftwareItem | null> {
  await prisma.$executeRaw`
    UPDATE it_software SET
      id_company = ${input.companyId},
      kind = ${input.kind},
      description = ${input.description},
      provider = ${orNull(input.provider)},
      purchase_date = ${sqlDate(input.purchaseDate)},
      expiration_date = ${sqlDate(input.expirationDate)},
      licenses = ${input.licenses},
      assigned_to = ${orNull(input.assignedTo)},
      cost = ${input.cost},
      license_type = ${orNull(input.licenseType)},
      notify_emails = ${joinEmails(input.notifyEmails)},
      platform_email = ${orNull(input.platformEmail)},
      category = ${orNull(input.category)},
      provider_url = ${orNull(input.providerUrl)},
      version = ${orNull(input.version)},
      last_update_date = ${sqlDate(input.lastUpdateDate)},
      id_department = ${input.areaId},
      generation_date = ${sqlDate(input.generationDate)},
      generation_months = ${input.generationMonths},
      updated_at = SYSUTCDATETIME(),
      updated_by = ${user}
    WHERE id = ${id}
  `;
  return loadSoftwareById(id);
}
