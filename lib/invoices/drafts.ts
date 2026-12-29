import 'server-only';
import { prisma } from '../prisma';
import { ATTACHMENT_RULES, validateAttachments } from '../purchases/attachments';
import { ensureOneDriveFolderPath, uploadFileToOneDriveFolder } from '../onedrive/graphFolderUpload';
import { oneDriveRoot } from '../onedrive/root';
import { useGetMicrosoftToken as getMicrosoftToken } from '../../components/microsoft-365/useGetMicrosoftToken';
import { createAndSendNotifications } from '../notifications.js';
import { fireAndForgetNotification } from '../notificationEvents';
import type { InvoiceAssignee } from './assignment';
import { departmentHeader, type InvoiceDepartment } from './department';
import { invoiceWarehouse } from './warehouse';

export const SAPSEND_AUTHORIZERS = 51;

const PDF_RULES = { extensions: ['.pdf'], maxBytes: ATTACHMENT_RULES.maxBytes, maxFiles: ATTACHMENT_RULES.maxFiles };

const INVALID_INVOICE_CHARS = /["*:<>?/\\|#%]/;

const notify = createAndSendNotifications as unknown as (
  emails: string[],
  payload: { title: string; body: string; url?: string; tag?: string }
) => Promise<unknown>;

export function invoiceNumberError(invoiceNumber: string): string | null {
  if (!invoiceNumber) return 'Ingresa el número de la factura.';
  if (invoiceNumber.length > 100) return 'El número de la factura admite máximo 100 caracteres.';
  if (INVALID_INVOICE_CHARS.test(invoiceNumber)) {
    return 'El número de la factura no puede tener los caracteres " * : < > ? / \\ | # %.';
  }
  return null;
}

export function invoicePdfError(files: File[]): string | null {
  const check = validateAttachments(
    files.map((f) => ({ name: f.name, size: f.size })),
    PDF_RULES
  );
  if (check.error) return files.length === 0 ? 'Adjunta el PDF de la factura.' : check.error;
  if (check.rejected.length > 0) return check.rejected.map((r) => r.error).join(' ');
  return null;
}

export async function readInvoiceConfig(
  companyId: number
): Promise<{ ok: true; series: number | null; warehouse: string | null } | { ok: false }> {
  try {
    const row = await prisma.purchaseCompanyConfig.findUnique({
      where: { id_company: companyId },
      select: { invoice_series: true, default_warehouse: true },
    });
    return { ok: true, series: row?.invoice_series ?? null, warehouse: invoiceWarehouse(companyId, row?.default_warehouse) };
  } catch (error) {
    console.error('Invoices: cannot read purchase_company_config.invoice_series (script or prisma generate missing?):', error);
    return { ok: false };
  }
}

export const SERIES_ERROR = 'No se pudo leer la serie de facturas de la empresa. Avisa a sistemas. No se creó nada.';

export async function uploadInvoicePdfs(folderName: string, files: File[]): Promise<{ folder: string; link: string | null }> {
  const token = await getMicrosoftToken();
  if (!token) throw new Error('Sin token de Microsoft Graph');
  const segments = [oneDriveRoot(), 'CNT', 'FAC', folderName];
  const folderId = await ensureOneDriveFolderPath(token, segments);
  let link: string | null = null;
  for (const file of files) {
    const item = await uploadFileToOneDriveFolder(
      token,
      folderId,
      file.name,
      Buffer.from(await file.arrayBuffer()),
      'application/pdf',
      'rename'
    );
    link ??= item.webUrl ?? null;
  }
  return { folder: segments.join('/'), link };
}

export function formatMoney(value: unknown): string {
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 0 }) : String(value ?? '');
}

export function notifyInvoiceAuthorizers(
  emails: string[],
  info: { companyId: number; docEntry: number; invoiceNumber: string; supplier: string; total: unknown; creatorEmail: string }
): void {
  const creator = info.creatorEmail.toLowerCase();
  const to = [...new Set(emails.filter((e) => e && e.toLowerCase() !== creator))];
  if (to.length === 0) {
    console.warn(`Invoices: no authorizer to notify for draft ${info.docEntry} (company ${info.companyId}).`);
    return;
  }
  fireAndForgetNotification(
    notify(to, {
      title: 'Autorización de factura pendiente',
      body: `Factura ${info.invoiceNumber} · ${info.supplier} · Valor ${formatMoney(info.total)}`,
      url: '/process/authorization',
      tag: `invoice-authorization-${info.companyId}-${info.docEntry}`,
    })
  );
}

/**
 * U_SEND_User* hold the person who authorizes, as in SAPSEND. The creator is kept in supplier_invoice_draft.
 * sapsendDepartmentId: department of the person in SAPSEND, so the invoice also shows there; U_SL_Dep still rules here.
 */
export function assigneeHeader(
  department: InvoiceDepartment,
  assignee: InvoiceAssignee,
  sapsendDepartmentId: number | null = null
): Record<string, unknown> {
  return {
    ...(sapsendDepartmentId != null ? { U_SEND_Dep: String(sapsendDepartmentId) } : {}),
    ...departmentHeader(department),
    ...(assignee.name ? { U_SEND_UserName: assignee.name, RequesterName: assignee.name } : {}),
    ...(assignee.email ? { U_SEND_UserEmail: assignee.email } : {}),
    ...(assignee.sapsendUserId != null ? { U_SEND_UserId: assignee.sapsendUserId } : {}),
  };
}

/** Throws when it cannot be stored: see recordCreatorOrUndo. */
export async function recordInvoiceDraft(
  companyId: number,
  docEntry: number,
  userId: string,
  department: InvoiceDepartment
): Promise<void> {
  const key = { company_id: companyId, draft_doc_entry: docEntry };
  await prisma.supplierInvoiceDraft.upsert({
    where: { company_id_draft_doc_entry: key },
    create: { ...key, created_by: userId, department_id: department.id, department_source: department.source },
    update: { created_by: userId, department_id: department.id, department_source: department.source },
  });
}
