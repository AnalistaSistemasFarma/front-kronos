import type { AttachmentRules } from '../purchases/attachments';

/**
 * Attachments of a sales offer (Nicolás Rivera, 2026-12-01): the customer PO and other annexes go to SAP
 * Attachments2 and the offer draft points to them (AttachmentEntry); the sales order inherits the same entry.
 * File names are cleaned with sapSafeFilename (accents, ñ and special characters break SAP). PURE.
 */
export const SALES_ATTACHMENT_RULES: AttachmentRules = {
  extensions: ['.pdf', '.jpg', '.jpeg', '.png', '.xlsx', '.xls', '.docx', '.doc'],
  maxBytes: 10 * 1024 * 1024,
  maxFiles: 10,
};

/** Accept attribute for the file input. */
export const SALES_ATTACHMENT_ACCEPT = SALES_ATTACHMENT_RULES.extensions.join(',');

/** Annexes can be added while the offer draft is open and has no order yet (state A). */
export function canAttachToOffer(draft: { DocObjectCode?: unknown; DocumentStatus?: unknown; U_SEND_State?: unknown }): { ok: boolean; error?: string } {
  if (draft.DocObjectCode !== 'oOrders') return { ok: false, error: 'El documento no es una oferta de venta.' };
  if (draft.DocumentStatus && draft.DocumentStatus !== 'bost_Open') return { ok: false, error: 'La oferta está cerrada: ya no se pueden agregar anexos.' };
  if (String(draft.U_SEND_State ?? '') === 'A') return { ok: false, error: 'La oferta ya tiene pedido: agregue los anexos en el pedido de SAP.' };
  return { ok: true };
}

export interface AttachmentFile {
  line: number;
  name: string;
  date: string | null;
}

/** Files of an Attachments2 record (FileName may already carry the extension). */
export function attachmentFiles(att: { Attachments2_Lines?: Record<string, unknown>[] } | null | undefined): AttachmentFile[] {
  return (att?.Attachments2_Lines ?? []).map((l, i) => {
    const base = String(l.FileName ?? '');
    const ext = l.FileExtension ? `.${String(l.FileExtension)}` : '';
    return {
      line: Number(l.LineNum ?? i),
      name: ext && !base.toLowerCase().endsWith(ext.toLowerCase()) ? `${base}${ext}` : base,
      date: l.AttachmentDate ? String(l.AttachmentDate).slice(0, 10) : null,
    };
  });
}
