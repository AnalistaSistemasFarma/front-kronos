/**
 * Dashboard TI - knowledge repository (2026-12-01): «Manual y configuración»
 * files of software records and of some hardware, plus the update history of
 * software. Pure helpers.
 */

export const KNOWLEDGE_TARGETS = ['software', 'asset'] as const;
export type KnowledgeTarget = (typeof KNOWLEDGE_TARGETS)[number];
export const isKnowledgeTarget = (v: unknown): v is KnowledgeTarget =>
  typeof v === 'string' && (KNOWLEDGE_TARGETS as readonly string[]).includes(v);

/** Hardware that keeps manuals: printers, IP phones, scanners, biometric readers and cameras. */
export function hasManualsType(type: string | null | undefined): boolean {
  const t = (type ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return /impresora|printer|telefono|\bip phone|escaner|scanner|biometric|camara|cctv|\bdvr\b|\bnvr\b/.test(t);
}

export interface SoftwareUpdateInput {
  updateDate: string;
  version: string;
  description: string;
}

export interface SoftwareUpdate extends SoftwareUpdateInput {
  id: number;
  createdAt: string | null;
  createdBy: string | null;
}

export function validateSoftwareUpdate(body: unknown): { ok: true; value: SoftwareUpdateInput } | { ok: false; error: string } {
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const updateDate = String(src.updateDate ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(updateDate) || Number.isNaN(Date.parse(`${updateDate}T00:00:00Z`))) {
    return { ok: false, error: 'Elija la fecha de la actualización.' };
  }
  const version = String(src.version ?? '').trim().slice(0, 100);
  const description = String(src.description ?? '').trim();
  if (!version && !description) return { ok: false, error: 'Escriba la versión o qué se actualizó.' };
  if (description.length > 500) return { ok: false, error: 'La descripción admite máximo 500 caracteres.' };
  return { ok: true, value: { updateDate, version, description } };
}
