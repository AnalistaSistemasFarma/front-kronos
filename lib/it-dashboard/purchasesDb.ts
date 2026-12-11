import { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';
import { cleanLabel } from './aggregate';
import { isExcludedAssetType, isExcludedCompany } from './constants';
import type { PurchaseRow } from './purchases';
import { kindLabel } from './software';

const day = (v: Date | string | null): string => (v ? new Date(v).toISOString().slice(0, 10) : '');

/** Hardware (assets.purchaseDate) and software (it_software.purchase_date) bought between from and to. */
export async function loadPurchases(from: string, to: string, companyId: number | null): Promise<PurchaseRow[]> {
  const hwCompany = companyId == null ? Prisma.empty : Prisma.sql`AND a.id_company_asset = ${companyId}`;
  const swCompany = companyId == null ? Prisma.empty : Prisma.sql`AND s.id_company = ${companyId}`;
  const [hardware, software] = await Promise.all([
    prisma.$queryRaw<
      Array<{ id: number; companyId: number | null; company: string | null; type: string | null; name: string | null; label: string | null; model: string | null; purchaseDate: Date; cost: number | null; status: string | null }>
    >(Prisma.sql`
      SELECT a.id, a.id_company_asset AS companyId, c.company, ta.type_asset AS type, a.name, a.label, a.model,
             a.purchaseDate AS purchaseDate, CAST(a.equipment_cost AS float) AS cost, sta.status_asset AS status
      FROM assets a
      LEFT JOIN subtype_asset sa ON sa.id = a.id_subtype_asset
      LEFT JOIN type_asset ta ON ta.id = sa.id_type_asset
      LEFT JOIN status_asset sta ON sta.id = a.id_status_asset
      LEFT JOIN company c ON c.id_company = a.id_company_asset
      WHERE a.purchaseDate IS NOT NULL
        AND CAST(a.purchaseDate AS date) BETWEEN CAST(${from} AS date) AND CAST(${to} AS date)
        ${hwCompany}
    `),
    prisma.$queryRaw<
      Array<{ id: number; companyId: number; company: string | null; kind: string; description: string; provider: string | null; purchaseDate: Date; licenses: number | null; cost: number | null }>
    >(Prisma.sql`
      SELECT s.id, s.id_company AS companyId, c.company, s.kind, s.description, s.provider,
             s.purchase_date AS purchaseDate, s.licenses, CAST(s.cost AS float) AS cost
      FROM it_software s
      LEFT JOIN company c ON c.id_company = s.id_company
      WHERE s.purchase_date IS NOT NULL
        AND s.purchase_date BETWEEN CAST(${from} AS date) AND CAST(${to} AS date)
        ${swCompany}
    `),
  ]);

  const rows: PurchaseRow[] = [
    ...hardware
      .filter((h) => !isExcludedCompany(h.company) && !isExcludedAssetType(h.type))
      .map((h) => ({
        source: 'hardware' as const,
        id: Number(h.id),
        companyId: h.companyId == null ? null : Number(h.companyId),
        company: cleanLabel(h.company, 'Sin empresa'),
        type: cleanLabel(h.type, 'Sin tipo'),
        description: [h.name, h.model, h.label ? `(${h.label})` : ''].filter(Boolean).join(' ').trim() || `Activo ${h.id}`,
        provider: '',
        purchaseDate: day(h.purchaseDate),
        quantity: 1,
        cost: h.cost == null ? null : Number(h.cost),
      })),
    ...software
      .filter((s) => !isExcludedCompany(s.company))
      .map((s) => {
        const qty = s.licenses == null ? 1 : Number(s.licenses);
        const unit = s.cost == null ? null : Number(s.cost);
        return {
          source: 'software' as const,
          id: Number(s.id),
          companyId: Number(s.companyId),
          company: cleanLabel(s.company, 'Sin empresa'),
          type: kindLabel(s.kind) || 'Software',
          description: s.description,
          provider: s.provider ?? '',
          purchaseDate: day(s.purchaseDate),
          quantity: qty,
          // Cost is per license since 2026-12-04 (Costo UND).
          cost: unit == null ? null : Math.round(unit * (s.licenses == null ? 1 : qty) * 100) / 100,
        };
      }),
  ];
  return rows.sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate) || a.company.localeCompare(b.company));
}
