import { randomUUID } from 'node:crypto';
import { SgcError } from '../sgc/errors';
import type { BiomedAccess } from './access';
import type { BiomedDb, InvActor } from './inventario';
import { brandName } from '../brand/config';

/**
 * BIOMEDICAL ENGINEERING · DELIVERY ACTS AND TECHNICAL VISIT (2026-12-15; CCAA meeting 2026-12-14). Generated from the
 * selected serials, on the current form of the SGC when Calidad enabled it in the module:
 *  - OLP-GCC-04-FR-001: delivery of a pump to a product specialist (fixed asset in «dotación»);
 *  - OLP-GCC-04-FR-002: delivery or inventory at a customer (comodato, demo or inventory);
 *  - OLP-GCC-04-FR-010: technical visit = end of contract: findings per serial and the total list of spare parts, signed
 *    by the customer.
 * Each act leaves an event in the history of every equipment (traceability). The PDF is printed and signed by hand
 * until the signature module covers it.
 */

export const ACT_KINDS = ['staff_delivery', 'customer_delivery', 'technical_visit'] as const;
export type ActKind = (typeof ACT_KINDS)[number];

export const ACT_FORMS: Record<ActKind, { code: string; title: string; action: string }> = {
  staff_delivery: { code: 'OLP-GCC-04-FR-001', title: 'Acta de entrega de equipos biomédicos de dotación', action: 'staff_delivery_act' },
  customer_delivery: { code: 'OLP-GCC-04-FR-002', title: 'Acta de entrega o inventario de equipos biomédicos', action: 'customer_delivery_act' },
  technical_visit: { code: 'OLP-GCC-04-FR-010', title: 'Visita técnica (terminación de contrato)', action: 'technical_visit' },
};

export const DELIVERY_PURPOSES = ['comodato', 'demo', 'inventory'] as const;
export type DeliveryPurpose = (typeof DELIVERY_PURPOSES)[number];
export const DELIVERY_PURPOSE_LABELS: Record<DeliveryPurpose, string> = { comodato: 'Comodato', demo: 'Demostración', inventory: 'Inventario' };

export const MAX_ACT_EQUIPMENT = 500;

export interface ActFinding {
  finding: string | null;
  /** Spare parts this equipment needs (name and quantity). */
  parts: { name: string; quantity: number }[];
}

export interface ActInput {
  kind: ActKind;
  equipmentIds: number[];
  recipientName: string;
  recipientId: string | null;
  recipientRole: string | null;
  purpose: DeliveryPurpose | null;
  notes: string | null;
  findings: Record<number, ActFinding>;
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '') || null;

/** Validates the act request. */
export function parseActInput(raw: Record<string, unknown>): ActInput {
  const kind = String(raw.kind ?? '') as ActKind;
  if (!ACT_KINDS.includes(kind)) throw new SgcError('Elija el tipo de documento.', 400);
  const ids = Array.isArray(raw.equipmentIds) ? [...new Set(raw.equipmentIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
  if (!ids.length) throw new SgcError('Seleccione al menos un equipo.', 400);
  if (ids.length > MAX_ACT_EQUIPMENT) throw new SgcError(`Máximo ${MAX_ACT_EQUIPMENT} equipos por documento.`, 400);
  const recipientName = text(raw.recipientName, 200);
  if (!recipientName) throw new SgcError(kind === 'staff_delivery' ? 'Escriba el nombre del especialista que recibe.' : 'Escriba quién recibe o firma por el cliente.', 400);
  const purpose = kind === 'customer_delivery' ? (String(raw.purpose ?? '') as DeliveryPurpose) : null;
  if (kind === 'customer_delivery' && !DELIVERY_PURPOSES.includes(purpose as DeliveryPurpose)) throw new SgcError('Elija el motivo de la entrega (comodato, demostración o inventario).', 400);
  const findings: Record<number, ActFinding> = {};
  if (kind === 'technical_visit' && raw.findings && typeof raw.findings === 'object') {
    for (const [k, v] of Object.entries(raw.findings as Record<string, unknown>)) {
      const id = Number(k);
      if (!ids.includes(id) || !v || typeof v !== 'object') continue;
      const f = v as { finding?: unknown; parts?: unknown };
      const parts = Array.isArray(f.parts)
        ? f.parts
            .map((p) => ({ name: text((p as { name?: unknown }).name, 200), quantity: Number((p as { quantity?: unknown }).quantity) }))
            .filter((p): p is { name: string; quantity: number } => Boolean(p.name) && Number.isFinite(p.quantity) && p.quantity > 0 && p.quantity <= 10000)
            .slice(0, 30)
        : [];
      findings[id] = { finding: text(f.finding, 1000), parts };
    }
  }
  return { kind, equipmentIds: ids, recipientName, recipientId: text(raw.recipientId, 50), recipientRole: text(raw.recipientRole, 120), purpose, notes: text(raw.notes, 2000), findings };
}

/** Total spare parts of a technical visit (same name, case and spaces aside, are added). */
export function totalParts(findings: Record<number, ActFinding>): { name: string; quantity: number }[] {
  const m = new Map<string, { name: string; quantity: number }>();
  for (const f of Object.values(findings))
    for (const p of f.parts) {
      const key = p.name.toLowerCase();
      const x = m.get(key) ?? { name: p.name, quantity: 0 };
      x.quantity += p.quantity;
      m.set(key, x);
    }
  return [...m.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, 'es'));
}

export interface ActForm {
  code: string;
  title: string;
  version: number | null;
}

/** The form of the act in the SGC (current version), or its fixed code when it is not published yet. */
export async function findActForm(db: BiomedDb, idCompany: number, kind: ActKind): Promise<ActForm> {
  const base = ACT_FORMS[kind];
  const doc = await db.sgcDocument.findFirst({ where: { id_company: idCompany, code: base.code, status: 'vigente' }, select: { title: true, current_version_id: true } });
  if (!doc?.current_version_id) return { code: base.code, title: base.title, version: null };
  const v = await db.sgcDocumentVersion.findUnique({ where: { id_document_version: doc.current_version_id }, select: { version_number: true } });
  return { code: base.code, title: doc.title, version: v?.version_number ?? null };
}

type ActEquipment = { id_biomed_equipo: number; codigo_interno: string | null; equipo: string; marca: string | null; modelo: string | null; serie: string; cliente: string | null; sede: string | null; ciudad: string | null; software_version: string | null };

/** Builds the act, records one event per equipment and returns the HTML (the route turns it into a PDF). */
export async function createAct(db: BiomedDb, access: BiomedAccess, raw: Record<string, unknown>, actor: InvActor, actorName: string) {
  if (!access.canUse) throw new SgcError('Sin acceso a Ingeniería biomédica.', 403);
  const input = parseActInput(raw);
  const equipment = (await db.biomedEquipo.findMany({
    where: { id_company: access.idCompany, id_biomed_equipo: { in: input.equipmentIds } },
    select: { id_biomed_equipo: true, codigo_interno: true, equipo: true, marca: true, modelo: true, serie: true, cliente: true, sede: true, ciudad: true, software_version: true },
    orderBy: { serie: 'asc' },
  })) as ActEquipment[];
  if (equipment.length !== input.equipmentIds.length) throw new SgcError('Algún equipo seleccionado ya no está en el inventario: actualice la lista.', 409);
  const form = await findActForm(db, access.idCompany, input.kind);
  const number = `${ACT_FORMS[input.kind].code.slice(-6)}-${randomUUID().slice(0, 8).toUpperCase()}`;
  const now = new Date();
  const email = actor.email.trim().toLowerCase();
  await db.$transaction(
    async (tx) => {
      for (let i = 0; i < equipment.length; i += 100) {
        await tx.biomedEquipoEvento.createMany({
          data: equipment.slice(i, i + 100).map((e) => ({
            id_company: access.idCompany,
            id_biomed_equipo: e.id_biomed_equipo,
            accion: ACT_FORMS[input.kind].action,
            despues: JSON.stringify({
              act: number,
              form: form.code,
              recipient: input.recipientName,
              ...(input.purpose ? { purpose: input.purpose } : {}),
              ...(input.findings[e.id_biomed_equipo] ? { finding: input.findings[e.id_biomed_equipo] } : {}),
            }),
            justificacion: input.notes,
            lote: number,
            actor_email: email,
            ip: actor.ip ?? null,
          })),
        });
      }
    },
    { timeout: 120_000, maxWait: 10_000 }
  );
  return { number, html: actHtml(input, equipment, form, { companyName: access.companyName, actorName, generatedAt: now, number }) };
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

export function actHtml(input: ActInput, equipment: ActEquipment[], form: ActForm, meta: { companyName: string; actorName: string; generatedAt: Date; number: string }): string {
  const date = meta.generatedAt.toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: 'long', year: 'numeric' });
  const visit = input.kind === 'technical_visit';
  const customer = [...new Set(equipment.map((e) => e.cliente).filter(Boolean))].join(', ');
  const site = [...new Set(equipment.map((e) => [e.sede, e.ciudad].filter(Boolean).join(' · ')).filter(Boolean))].join(', ');
  const rows = equipment
    .map((e, i) => {
      const f = input.findings[e.id_biomed_equipo];
      const extra = visit
        ? `<td>${esc(f?.finding ?? 'Sin novedad')}</td><td>${f?.parts.length ? f.parts.map((p) => `${esc(p.name)} × ${p.quantity}`).join('<br>') : '—'}</td>`
        : `<td>${esc(e.software_version ?? '—')}</td>`;
      return `<tr><td>${i + 1}</td><td>${esc(e.equipo)}</td><td>${esc(e.marca ?? '—')}</td><td>${esc(e.modelo ?? '—')}</td><td>${esc(e.serie)}</td><td>${esc(e.codigo_interno ?? '—')}</td>${extra}</tr>`;
    })
    .join('');
  const parts = visit ? totalParts(input.findings) : [];
  const recipientLabel = input.kind === 'staff_delivery' ? 'Especialista de producto que recibe' : 'Recibe por el cliente';
  const intro =
    input.kind === 'staff_delivery'
      ? `Se entrega en dotación al especialista de producto <b>${esc(input.recipientName)}</b> el (los) equipo(s) relacionado(s), en buen estado de funcionamiento. El especialista se compromete a su cuidado y a devolverlo al terminar su contrato.`
      : input.kind === 'customer_delivery'
        ? `Se entrega en <b>${esc(DELIVERY_PURPOSE_LABELS[input.purpose!])}</b> a <b>${esc(customer || input.recipientName)}</b>${site ? ` (${esc(site)})` : ''} el (los) equipo(s) relacionado(s).`
        : `Visita técnica por terminación de contrato con <b>${esc(customer || input.recipientName)}</b>${site ? ` (${esc(site)})` : ''}: verificación global del estado de los equipos y de los repuestos que necesitan.`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(form.title)} ${esc(meta.number)}</title><style>
@page { size: A4; margin: 1.5cm 1.4cm; }
body { font-family: Calibri, 'Segoe UI', Arial, sans-serif; font-size: 9.5pt; color: #1a1a1a; margin: 0; }
.header { display: grid; grid-template-columns: 1fr 2fr 1fr; border: 1px solid #555; margin-bottom: 10pt; }
.header div { padding: 5pt; border-right: 1px solid #555; } .header div:last-child { border-right: 0; font-size: 8.5pt; }
.header h1 { font-size: 12pt; margin: 0; text-align: center; text-transform: uppercase; }
table { border-collapse: collapse; width: 100%; } th, td { border: 1px solid #999; padding: 3pt 4pt; text-align: left; vertical-align: top; }
th { background: #eef2f6; } thead { display: table-header-group; } tr { break-inside: avoid; }
h2 { font-size: 10.5pt; margin: 12pt 0 4pt; }
.signs { display: grid; grid-template-columns: 1fr 1fr; gap: 24pt; margin-top: 34pt; } .signs div { border-top: 1px solid #333; padding-top: 4pt; font-size: 9pt; }
.footer { margin-top: 14pt; font-size: 8pt; color: #666; }
</style></head><body>
<div class="header"><div><b>${esc(meta.companyName)}</b></div><div><h1>${esc(form.title)}</h1></div>
<div>Código: ${esc(form.code)}<br>Versión: ${form.version ?? '—'}<br>No.: ${esc(meta.number)}<br>Fecha: ${esc(date)}</div></div>
<p>${intro}</p>
<table><thead><tr><th>#</th><th>Equipo</th><th>Marca</th><th>Modelo</th><th>Serie</th><th>Código interno</th>${visit ? '<th>Hallazgos</th><th>Repuestos que requiere</th>' : '<th>Versión de software</th>'}</tr></thead><tbody>${rows}</tbody></table>
<p>Total de equipos: <b>${equipment.length}</b></p>
${visit ? `<h2>Listado total de repuestos requeridos</h2>${parts.length ? `<table><thead><tr><th>Repuesto</th><th>Cantidad</th></tr></thead><tbody>${parts.map((p) => `<tr><td>${esc(p.name)}</td><td>${p.quantity}</td></tr>`).join('')}</tbody></table>` : '<p>Ningún equipo requiere repuestos.</p>'}` : ''}
${input.notes ? `<h2>Observaciones</h2><p>${esc(input.notes)}</p>` : ''}
<div class="signs">
<div><b>Entrega / Ingeniería biomédica</b><br>${esc(meta.actorName)}<br>Firma:</div>
<div><b>${esc(recipientLabel)}</b><br>${esc(input.recipientName)}${input.recipientId ? `<br>Documento: ${esc(input.recipientId)}` : ''}${input.recipientRole ? `<br>Cargo: ${esc(input.recipientRole)}` : ''}<br>Firma:</div>
</div>
<div class="footer">Generado desde ${brandName()} · Ingeniería biomédica. Impreso fuera del sistema es copia no controlada.</div>
</body></html>`;
}
