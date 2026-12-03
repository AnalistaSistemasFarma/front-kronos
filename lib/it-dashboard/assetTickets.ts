/**
 * Dashboard TI - help-desk tickets linked to a hardware asset (2026-12-03).
 * The link is the existing column case.id_active (unused until now). Pure helpers.
 */

export const TICKET_TYPES = ['Incidente', 'Solicitud'] as const;
export const TICKET_PRIORITIES = ['Baja', 'Media', 'Alta'] as const;
export const TICKET_SITES = ['Administrativa', 'Planta', 'Celta'] as const;

export interface AssetTicketInput {
  caseType: (typeof TICKET_TYPES)[number];
  priority: (typeof TICKET_PRIORITIES)[number];
  site: (typeof TICKET_SITES)[number];
  subject: string;
  description: string;
  categoryId: number;
  subcategoryId: number;
  activityId: number;
  departmentId: number;
  /** id_subprocess_user_company of the technician, or null (unassigned). */
  technicianId: number | null;
}

export interface AssetTicket {
  id: number;
  subject: string;
  caseType: string;
  priority: string;
  status: string;
  technician: string | null;
  createdAt: string | null;
}

const asText = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());
const asId = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** Subject stored in the case: «[asset label] subject», so the help-desk list shows the asset. */
export function ticketSubject(asset: { label: string | null; name: string | null }, subject: string): string {
  const tag = (asset.label || asset.name || '').trim();
  const s = subject.trim();
  return (tag && !s.startsWith(`[${tag}]`) ? `[${tag}] ${s}` : s).slice(0, 1000);
}

export function validateAssetTicket(body: unknown): { ok: true; value: AssetTicketInput } | { ok: false; errors: Record<string, string> } {
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const errors: Record<string, string> = {};
  const caseType = asText(src.caseType);
  const priority = asText(src.priority);
  const site = asText(src.site);
  const subject = asText(src.subject);
  const description = asText(src.description);
  if (!(TICKET_TYPES as readonly string[]).includes(caseType)) errors.caseType = 'Elija el tipo';
  if (!(TICKET_PRIORITIES as readonly string[]).includes(priority)) errors.priority = 'Elija la prioridad';
  if (!(TICKET_SITES as readonly string[]).includes(site)) errors.site = 'Elija el sitio';
  if (!subject) errors.subject = 'Escriba el asunto';
  else if (subject.length > 200) errors.subject = 'Máximo 200 caracteres';
  if (!description) errors.description = 'Escriba la descripción';
  else if (description.length > 4000) errors.description = 'Máximo 4.000 caracteres';
  const categoryId = asId(src.categoryId);
  const subcategoryId = asId(src.subcategoryId);
  const activityId = asId(src.activityId);
  const departmentId = asId(src.departmentId);
  if (!categoryId) errors.categoryId = 'Elija la categoría';
  if (!subcategoryId) errors.subcategoryId = 'Elija la subcategoría';
  if (!activityId) errors.activityId = 'Elija la actividad';
  if (!departmentId) errors.departmentId = 'Elija el departamento';
  const technicianId = src.technicianId == null || src.technicianId === '' ? null : asId(src.technicianId);
  if (src.technicianId != null && src.technicianId !== '' && technicianId == null) errors.technicianId = 'Técnico no válido';
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      caseType: caseType as AssetTicketInput['caseType'],
      priority: priority as AssetTicketInput['priority'],
      site: site as AssetTicketInput['site'],
      subject,
      description,
      categoryId: categoryId!,
      subcategoryId: subcategoryId!,
      activityId: activityId!,
      departmentId: departmentId!,
      technicianId,
    },
  };
}
