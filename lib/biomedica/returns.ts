import type { PrismaClient } from '../../app/generated/prisma';
import { SgcError } from '../sgc/errors';
import type { SgcEmailResult, SgcMailer } from '../sgc/email';
import { BIOMED_SUBPROCESS_URL, type BiomedAccess } from './access';
import { brandText } from '../brand/config';

/**
 * BIOMEDICAL ENGINEERING · RETURNS (2026-12-14, CCAA meeting with Juan Mora and Byron Guerrero; format OLP-GCC-04-FR-009).
 * A distributed pump that comes back goes to status «devuelto» with one reason from the company list, and the
 * biomedical engineers get an email. The list is edited in the module (the reasons are defined by Byron).
 */

export type ReturnsDb = Pick<PrismaClient, 'biomedReturnReason' | 'subprocessUserCompany'>;

export const MAX_REASON_LENGTH = 200;
export const MAX_REASONS = 50;

export interface ReturnReasonDto {
  id: number;
  label: string;
  sortOrder: number;
  active: boolean;
}

function requireUse(access: BiomedAccess) {
  if (!access.canUse) throw new SgcError('Sin acceso al inventario de Ingeniería biomédica.', 403);
}

export async function listReturnReasons(db: ReturnsDb, access: BiomedAccess, includeInactive = false): Promise<ReturnReasonDto[]> {
  requireUse(access);
  const rows = await db.biomedReturnReason.findMany({
    where: { id_company: access.idCompany, ...(includeInactive ? {} : { active: true }) },
    orderBy: [{ sort_order: 'asc' }, { label: 'asc' }],
  });
  return rows.map((r) => ({ id: r.id_biomed_return_reason, label: r.label, sortOrder: r.sort_order, active: r.active }));
}

function cleanLabel(raw: unknown): string {
  const label = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (label.length < 3) throw new SgcError('Escriba la causal (mínimo 3 caracteres).', 400);
  if (label.length > MAX_REASON_LENGTH) throw new SgcError(`La causal admite máximo ${MAX_REASON_LENGTH} caracteres.`, 400);
  return label;
}

/** Creates a reason ({ label }) or changes one ({ id, label?, active?, sortOrder? }). Reasons are never deleted: they are deactivated. */
export async function saveReturnReason(db: ReturnsDb, access: BiomedAccess, input: { id?: unknown; label?: unknown; active?: unknown; sortOrder?: unknown }, actorEmail: string) {
  requireUse(access);
  const email = actorEmail.trim().toLowerCase();
  const sortOrder = input.sortOrder === undefined ? undefined : Math.max(0, Math.min(999, Math.floor(Number(input.sortOrder) || 0)));
  const duplicate = (e: unknown): never => {
    if ((e as { code?: string })?.code === 'P2002') throw new SgcError('Esa causal ya existe.', 409);
    throw e;
  };
  if (input.id === undefined || input.id === null) {
    const label = cleanLabel(input.label);
    const count = await db.biomedReturnReason.count({ where: { id_company: access.idCompany } });
    if (count >= MAX_REASONS) throw new SgcError(`Máximo ${MAX_REASONS} causales.`, 400);
    const row = await db.biomedReturnReason
      .create({ data: { id_company: access.idCompany, label, sort_order: sortOrder ?? count + 1, created_by: email } })
      .catch(duplicate);
    return { id: row.id_biomed_return_reason };
  }
  const id = Number(input.id);
  const current = Number.isInteger(id) ? await db.biomedReturnReason.findFirst({ where: { id_biomed_return_reason: id, id_company: access.idCompany } }) : null;
  if (!current) throw new SgcError('Causal no encontrada.', 404);
  await db.biomedReturnReason
    .update({
      where: { id_biomed_return_reason: id },
      data: {
        ...(input.label !== undefined ? { label: cleanLabel(input.label) } : {}),
        ...(typeof input.active === 'boolean' ? { active: input.active } : {}),
        ...(sortOrder !== undefined ? { sort_order: sortOrder } : {}),
        updated_by: email,
        updated_at: new Date(),
      },
    })
    .catch(duplicate);
  return { id };
}

/** The label of an ACTIVE reason of the company (what a return stores). */
export async function resolveReturnReason(db: ReturnsDb, idCompany: number, rawId: unknown): Promise<string> {
  const id = Number(rawId);
  const row = Number.isInteger(id) && id > 0 ? await db.biomedReturnReason.findFirst({ where: { id_biomed_return_reason: id, id_company: idCompany, active: true } }) : null;
  if (!row) throw new SgcError('Elija una causal de devolución de la lista.', 400);
  return row.label;
}

/** Active users with the biomedical engineering permission in the company (who receive the return notice). */
export async function biomedEngineerEmails(db: ReturnsDb, idCompany: number): Promise<string[]> {
  const grants = await db.subprocessUserCompany.findMany({
    where: { companyUser: { id_company: idCompany, user: { isActive: true } }, subprocess: { subprocess_url: BIOMED_SUBPROCESS_URL } },
    select: { companyUser: { select: { user: { select: { email: true } } } } },
  });
  return [...new Set(grants.map((g) => g.companyUser.user.email?.trim().toLowerCase()).filter((e): e is string => Boolean(e)))];
}

export interface ReturnedEquipment {
  serie: string;
  equipo: string;
  modelo: string | null;
  cliente: string | null;
}

/** Return notice by email. Never breaks the return: failures come back per recipient. */
export async function notifyReturn(
  db: ReturnsDb,
  mailer: SgcMailer,
  access: BiomedAccess,
  input: { equipment: ReturnedEquipment[]; reason: string; notes: string | null; actorEmail: string; at?: Date }
): Promise<SgcEmailResult[]> {
  const to = await biomedEngineerEmails(db, access.idCompany);
  if (to.length === 0 || input.equipment.length === 0) return [];
  const customers = [...new Set(input.equipment.map((e) => e.cliente).filter((c): c is string => Boolean(c)))];
  const series = input.equipment.map((e) => e.serie);
  const at = (input.at ?? new Date()).toLocaleString('es-CO', { timeZone: 'America/Bogota' });
  const rows = [
    { label: 'Empresa', value: access.companyName },
    { label: 'Equipos', value: String(input.equipment.length) },
    { label: 'Series', value: series.length > 30 ? `${series.slice(0, 30).join(', ')}… (+${series.length - 30})` : series.join(', ') },
    { label: 'Cliente', value: customers.join(', ') || 'Sin cliente' },
    { label: 'Causal', value: input.reason },
    { label: 'Observación', value: input.notes || 'Sin observación' },
    { label: 'Registró', value: input.actorEmail },
    { label: 'Fecha', value: at },
  ];
  return mailer(
    to.map((email) => ({
      to: email,
      title: `Devolución de equipos biomédicos · ${input.equipment.length} equipo(s)`,
      rows,
      outro: brandText('Los equipos quedaron en estado Devuelto en el inventario de Ingeniería biomédica de SynerLink. Revíselos y páselos a bodega o márquelos como dañados.'),
    }))
  );
}
