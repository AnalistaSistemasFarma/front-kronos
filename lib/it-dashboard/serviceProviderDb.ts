import { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';
import { cleanLabel } from './aggregate';
import { isExcludedCompany } from './constants';
import type { ServiceProvider, ServiceProviderInput } from './serviceProvider';

/** Table it_service_provider (prisma/manual/2026-12-01-it-dashboard-providers-knowledge.sql). */

type Row = {
  id: number;
  companyId: number;
  company: string | null;
  label: string | null;
  name: string;
  taxId: string | null;
  service: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  contractNumber: string | null;
  monthlyCost: number | null;
  startDate: Date | null;
  endDate: Date | null;
  notes: string | null;
  updatedAt: Date | null;
  updatedBy: string | null;
};

const day = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : '');

const toItem = (r: Row): ServiceProvider => ({
  id: Number(r.id),
  companyId: Number(r.companyId),
  company: cleanLabel(r.company, `Empresa ${r.companyId}`),
  label: r.label ?? '',
  name: r.name,
  taxId: r.taxId ?? '',
  service: r.service ?? '',
  contactName: r.contactName ?? '',
  phone: r.phone ?? '',
  email: r.email ?? '',
  website: r.website ?? '',
  contractNumber: r.contractNumber ?? '',
  monthlyCost: r.monthlyCost == null ? null : Number(r.monthlyCost),
  startDate: day(r.startDate),
  endDate: day(r.endDate),
  notes: r.notes ?? '',
  updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
  updatedBy: r.updatedBy,
});

const SELECT = Prisma.sql`
  SELECT p.id, p.id_company AS companyId, c.company, p.label, p.name, p.tax_id AS taxId, p.service,
         p.contact_name AS contactName, p.phone, p.email, p.website, p.contract_number AS contractNumber,
         CAST(p.monthly_cost AS float) AS monthlyCost, p.start_date AS startDate, p.end_date AS endDate,
         p.notes, p.updated_at AS updatedAt, p.updated_by AS updatedBy
  FROM it_service_provider p
  LEFT JOIN company c ON c.id_company = p.id_company`;

export async function loadServiceProviders(companyId: number | null): Promise<ServiceProvider[]> {
  const where = companyId == null ? Prisma.empty : Prisma.sql`WHERE p.id_company = ${companyId}`;
  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`${SELECT} ${where} ORDER BY c.company, p.name`);
  return rows.filter((r) => !isExcludedCompany(r.company)).map(toItem);
}

export async function loadServiceProviderById(id: number): Promise<ServiceProvider | null> {
  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`${SELECT} WHERE p.id = ${id}`);
  return rows[0] ? toItem(rows[0]) : null;
}

const orNull = (v: string) => (v ? v : null);
/** Empty date as text + NULLIF: a JS null travels as INT and cannot go into a date column. */
const sqlDate = (v: string | null | undefined) => Prisma.sql`TRY_CONVERT(date, NULLIF(${v ?? ''}, N''))`;

export async function createServiceProvider(companyId: number, v: ServiceProviderInput, user: string): Promise<ServiceProvider | null> {
  const rows = await prisma.$queryRaw<Array<{ id: number }>>`
    INSERT INTO it_service_provider
      (id_company, label, name, tax_id, service, contact_name, phone, email, website, contract_number,
       monthly_cost, start_date, end_date, notes, updated_at, updated_by)
    OUTPUT INSERTED.id
    VALUES (${companyId}, ${orNull(v.label)}, ${v.name}, ${orNull(v.taxId)}, ${orNull(v.service)}, ${orNull(v.contactName)},
            ${orNull(v.phone)}, ${orNull(v.email)}, ${orNull(v.website)}, ${orNull(v.contractNumber)}, ${v.monthlyCost},
            ${sqlDate(v.startDate)}, ${sqlDate(v.endDate)}, ${orNull(v.notes)}, SYSUTCDATETIME(), ${user})
  `;
  return rows[0] ? loadServiceProviderById(Number(rows[0].id)) : null;
}

export async function updateServiceProvider(id: number, v: ServiceProviderInput, user: string): Promise<ServiceProvider | null> {
  await prisma.$executeRaw`
    UPDATE it_service_provider SET
      label = ${orNull(v.label)}, name = ${v.name}, tax_id = ${orNull(v.taxId)}, service = ${orNull(v.service)},
      contact_name = ${orNull(v.contactName)}, phone = ${orNull(v.phone)}, email = ${orNull(v.email)},
      website = ${orNull(v.website)}, contract_number = ${orNull(v.contractNumber)}, monthly_cost = ${v.monthlyCost},
      start_date = ${sqlDate(v.startDate)}, end_date = ${sqlDate(v.endDate)}, notes = ${orNull(v.notes)},
      updated_at = SYSUTCDATETIME(), updated_by = ${user}
    WHERE id = ${id}
  `;
  return loadServiceProviderById(id);
}

export async function deleteServiceProvider(id: number): Promise<boolean> {
  return (await prisma.$executeRaw`DELETE FROM it_service_provider WHERE id = ${id}`) > 0;
}
