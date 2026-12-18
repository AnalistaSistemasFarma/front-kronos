import { SgcError } from '../sgc/errors';
import type { BiomedAccess } from './access';
import type { BiomedDb, InvActor } from './inventario';
import { CHECK_RESULT_LABELS, MAINTENANCE_KIND_LABELS, type ChecklistItem, type MaintenanceKind } from './lifeRecordTypes';

/**
 * BIOMEDICAL ENGINEERING · CUSTOMER SIGNATURE IN BATCH (2026-12-15; CCAA meeting 2026-12-14). Today one of every ten
 * reports comes back signed. On site, after the maintenance of many pumps, the customer signs ONCE on the phone and the
 * signature goes on every maintenance report of the visit; the signed PDF can be emailed to the customer.
 * A maintenance is signed once; a signature is never changed (insert only).
 */

export const MAX_SIGNED_MAINTENANCE = 300;
export const PENDING_DAYS = 30;
const MAX_SIGNATURE_LENGTH = 400_000;

function assertCanUse(access: BiomedAccess) {
  if (!access.canUse) throw new SgcError('Sin acceso a Ingeniería biomédica.', 403);
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

export interface PendingMaintenance {
  id: number;
  equipmentId: number;
  serial: string;
  equipment: string;
  customer: string | null;
  performedOn: string;
  kind: MaintenanceKind;
  reportNumber: string | null;
}

/** Active maintenance of the given equipment in the last days, not signed yet by the customer. */
export async function pendingSignatures(db: BiomedDb, access: BiomedAccess, rawIds: unknown, now: Date = new Date()): Promise<PendingMaintenance[]> {
  assertCanUse(access);
  const ids = Array.isArray(rawIds) ? [...new Set(rawIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 1000) : [];
  if (!ids.length) return [];
  const since = new Date(now.getTime() - PENDING_DAYS * 86_400_000);
  const rows = await db.biomedMaintenance.findMany({
    where: { id_company: access.idCompany, equipment_id: { in: ids }, status: 'active', performed_on: { gte: since } },
    select: { id_biomed_maintenance: true, equipment_id: true, performed_on: true, kind: true, report_number: true },
    orderBy: [{ performed_on: 'desc' }, { id_biomed_maintenance: 'desc' }],
    take: 2000,
  });
  if (!rows.length) return [];
  const signed = new Set(
    (await db.biomedClientSignatureItem.findMany({ where: { maintenance_id: { in: rows.map((r) => r.id_biomed_maintenance) } }, select: { maintenance_id: true } })).map((s) => s.maintenance_id)
  );
  const equipment = new Map(
    (await db.biomedEquipo.findMany({ where: { id_company: access.idCompany, id_biomed_equipo: { in: ids } }, select: { id_biomed_equipo: true, serie: true, equipo: true, cliente: true } })).map((e) => [e.id_biomed_equipo, e])
  );
  return rows
    .filter((r) => !signed.has(r.id_biomed_maintenance))
    .map((r) => {
      const e = equipment.get(r.equipment_id);
      return { id: r.id_biomed_maintenance, equipmentId: r.equipment_id, serial: e?.serie ?? `#${r.equipment_id}`, equipment: e?.equipo ?? '', customer: e?.cliente ?? null, performedOn: isoDate(r.performed_on), kind: r.kind as MaintenanceKind, reportNumber: r.report_number };
    });
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '') || null;

export interface SignInput {
  maintenanceIds: number[];
  signerName: string;
  signerDocument: string | null;
  signerRole: string | null;
  signerEmail: string | null;
  signaturePng: string;
}

export function parseSignInput(raw: Record<string, unknown>): SignInput {
  const maintenanceIds = Array.isArray(raw.maintenanceIds) ? [...new Set(raw.maintenanceIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
  if (!maintenanceIds.length) throw new SgcError('Elija los mantenimientos que firma el cliente.', 400);
  if (maintenanceIds.length > MAX_SIGNED_MAINTENANCE) throw new SgcError(`Máximo ${MAX_SIGNED_MAINTENANCE} mantenimientos por firma.`, 400);
  const signerName = text(raw.signerName, 200);
  if (!signerName) throw new SgcError('Escriba el nombre de quien firma por el cliente.', 400);
  const signerEmail = text(raw.signerEmail, 320)?.toLowerCase() ?? null;
  if (signerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signerEmail)) throw new SgcError('El correo del cliente no es válido.', 400);
  const signaturePng = typeof raw.signaturePng === 'string' ? raw.signaturePng : '';
  if (!signaturePng.startsWith('data:image/png;base64,') || signaturePng.length < 200) throw new SgcError('Falta la firma del cliente.', 400);
  if (signaturePng.length > MAX_SIGNATURE_LENGTH) throw new SgcError('La imagen de la firma es demasiado grande.', 400);
  return { maintenanceIds, signerName, signerDocument: text(raw.signerDocument, 50), signerRole: text(raw.signerRole, 120), signerEmail, signaturePng };
}

/** Saves the signature and links it to each maintenance (all or nothing). */
export async function signMaintenance(db: BiomedDb, access: BiomedAccess, raw: Record<string, unknown>, actor: InvActor): Promise<{ id: number; signed: number }> {
  assertCanUse(access);
  const input = parseSignInput(raw);
  const rows = await db.biomedMaintenance.findMany({
    where: { id_company: access.idCompany, id_biomed_maintenance: { in: input.maintenanceIds }, status: 'active' },
    select: { id_biomed_maintenance: true, equipment_id: true },
  });
  if (rows.length !== input.maintenanceIds.length) throw new SgcError('Algún mantenimiento ya no está activo: actualice la lista.', 409);
  const already = await db.biomedClientSignatureItem.findMany({ where: { maintenance_id: { in: input.maintenanceIds } }, select: { maintenance_id: true } });
  if (already.length) throw new SgcError(`${already.length} mantenimiento(s) ya tienen la firma del cliente.`, 409);
  const equipment = await db.biomedEquipo.findMany({ where: { id_company: access.idCompany, id_biomed_equipo: { in: [...new Set(rows.map((r) => r.equipment_id))] } }, select: { cliente: true } });
  const customer = [...new Set(equipment.map((e) => e.cliente).filter((c): c is string => Boolean(c)))].join(', ').slice(0, 200) || null;
  const created = await db.$transaction(
    async (tx) => {
      const sig = await tx.biomedClientSignature.create({
        data: {
          id_company: access.idCompany,
          customer,
          signer_name: input.signerName,
          signer_document: input.signerDocument,
          signer_role: input.signerRole,
          signer_email: input.signerEmail,
          signature_png: input.signaturePng,
          created_by: actor.email.trim().toLowerCase(),
          ip: actor.ip ?? null,
        },
        select: { id_biomed_client_signature: true },
      });
      await tx.biomedClientSignatureItem.createMany({ data: input.maintenanceIds.map((id) => ({ id_biomed_client_signature: sig.id_biomed_client_signature, maintenance_id: id })) });
      return sig.id_biomed_client_signature;
    },
    { timeout: 60_000, maxWait: 10_000 }
  );
  return { id: created, signed: input.maintenanceIds.length };
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** All the maintenance reports of a signature, one per page, with the customer signature. */
export async function signedReportsHtml(db: BiomedDb, access: BiomedAccess, signatureId: number): Promise<{ html: string; signerEmail: string | null; customer: string | null; count: number }> {
  assertCanUse(access);
  const sig = await db.biomedClientSignature.findFirst({ where: { id_biomed_client_signature: signatureId, id_company: access.idCompany } });
  if (!sig) throw new SgcError('Firma no encontrada.', 404);
  const items = await db.biomedClientSignatureItem.findMany({ where: { id_biomed_client_signature: signatureId }, select: { maintenance_id: true } });
  const maint = await db.biomedMaintenance.findMany({ where: { id_company: access.idCompany, id_biomed_maintenance: { in: items.map((i) => i.maintenance_id) } }, orderBy: { performed_on: 'asc' } });
  const eq = new Map(
    (await db.biomedEquipo.findMany({ where: { id_company: access.idCompany, id_biomed_equipo: { in: [...new Set(maint.map((m) => m.equipment_id))] } } })).map((e) => [e.id_biomed_equipo, e])
  );
  const signedAt = sig.signed_at.toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' });
  const pages = maint
    .map((m) => {
      const e = eq.get(m.equipment_id);
      const checklist = (JSON.parse(m.checklist_json || '[]') as ChecklistItem[])
        .map((c) => `<tr><td>${esc(c.item)}</td><td>${esc(CHECK_RESULT_LABELS[c.result] ?? c.result)}</td><td>${esc(c.note ?? '')}</td></tr>`)
        .join('');
      return `<section class="page"><div class="header"><div><b>${esc(access.companyName)}</b></div><div><h1>Reporte de mantenimiento</h1></div><div>No.: ${esc(m.report_number ?? m.id_biomed_maintenance)}<br>Fecha: ${esc(isoDate(m.performed_on))}</div></div>
<table class="data"><tr><th>Cliente</th><td>${esc(e?.cliente ?? '—')}</td><th>Sede</th><td>${esc([e?.sede, e?.ciudad].filter(Boolean).join(' · ') || '—')}</td></tr>
<tr><th>Equipo</th><td>${esc(e?.equipo ?? '')}</td><th>Modelo</th><td>${esc(e?.modelo ?? '—')}</td></tr>
<tr><th>Serie</th><td>${esc(e?.serie ?? '')}</td><th>Tipo</th><td>${esc(MAINTENANCE_KIND_LABELS[m.kind as MaintenanceKind] ?? m.kind)}</td></tr></table>
<h2>Lista de chequeo</h2>${checklist ? `<table><thead><tr><th>Ítem</th><th>Resultado</th><th>Nota</th></tr></thead><tbody>${checklist}</tbody></table>` : '<p>Sin lista de chequeo.</p>'}
<h2>Observaciones</h2><p>${esc(m.notes ?? 'Sin observaciones.')}</p>
<div class="signs"><div><b>Realizó</b><br>${esc(m.responsible)}</div><div><b>Recibe a satisfacción (cliente)</b><br><img src="${sig.signature_png}" alt="Firma"><br>${esc(sig.signer_name)}${sig.signer_document ? ` · ${esc(sig.signer_document)}` : ''}${sig.signer_role ? `<br>${esc(sig.signer_role)}` : ''}<br><small>Firmado el ${esc(signedAt)}</small></div></div></section>`;
    })
    .join('');
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Reportes de mantenimiento firmados</title><style>
@page { size: A4; margin: 1.4cm; }
body { font-family: Calibri, 'Segoe UI', Arial, sans-serif; font-size: 9.5pt; color: #1a1a1a; margin: 0; }
.page { break-after: page; } .page:last-child { break-after: auto; }
.header { display: grid; grid-template-columns: 1fr 2fr 1fr; border: 1px solid #555; margin-bottom: 8pt; } .header div { padding: 5pt; border-right: 1px solid #555; } .header div:last-child { border-right: 0; }
h1 { font-size: 12pt; margin: 0; text-align: center; } h2 { font-size: 10.5pt; margin: 10pt 0 4pt; }
table { border-collapse: collapse; width: 100%; } th, td { border: 1px solid #999; padding: 3pt 4pt; text-align: left; vertical-align: top; } th { background: #eef2f6; }
.signs { display: grid; grid-template-columns: 1fr 1fr; gap: 20pt; margin-top: 18pt; } .signs img { max-height: 60pt; max-width: 100%; }
</style></head><body>${pages}</body></html>`;
  return { html, signerEmail: sig.signer_email, customer: sig.customer, count: maint.length };
}
