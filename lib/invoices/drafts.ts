import 'server-only';
import { prisma } from '../prisma';
import { ATTACHMENT_RULES, validateAttachments } from '../purchases/attachments';
import { ensureOneDriveFolderPath, uploadFileToOneDriveFolder } from '../onedrive/graphFolderUpload';
import { oneDriveRoot } from '../onedrive/root';
import { useGetMicrosoftToken as getMicrosoftToken } from '../../components/microsoft-365/useGetMicrosoftToken';
import { createAndSendNotifications } from '../notifications.js';
import { fireAndForgetNotification } from '../notificationEvents';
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
  emails: Promise<string[]>,
  info: { companyId: number; docEntry: number; invoiceNumber: string; supplier: string; total: unknown; creatorEmail: string }
): void {
  const creator = info.creatorEmail.toLowerCase();
  fireAndForgetNotification(
    emails.then((all) => {
      const to = [...new Set(all.filter((e) => e && e.toLowerCase() !== creator))];
      if (to.length === 0) {
        console.warn(`Invoices: no authorizer to notify for draft ${info.docEntry} (company ${info.companyId}).`);
        return;
      }
      return notify(to, {
        title: 'Autorización de factura pendiente',
        body: `Factura ${info.invoiceNumber} · ${info.supplier} · Valor ${formatMoney(info.total)}`,
        url: '/process/authorization',
        tag: `invoice-authorization-${info.companyId}-${info.docEntry}`,
      });
    })
  );
}

export async function creatorHeader(
  companyId: number,
  user: { id: string; email: string },
  department: InvoiceDepartment
): Promise<Record<string, unknown>> {
  const row = await prisma.companyUser.findFirst({
    where: { id_company: companyId, id_user: user.id },
    select: { id_user_sapsend: true, user: { select: { name: true } } },
  });
  const name = row?.user.name || user.email;
  return {
    ...departmentHeader(department),
    U_SEND_UserName: name,
    U_SEND_UserEmail: user.email,
    RequesterName: name,
    ...(row?.id_user_sapsend != null ? { U_SEND_UserId: row.id_user_sapsend } : {}),
  };
}

export async function recordInvoiceDraft(
  companyId: number,
  docEntry: number,
  userId: string,
  department: InvoiceDepartment
): Promise<void> {
  try {
    await prisma.supplierInvoiceDraft.create({
      data: {
        company_id: companyId,
        draft_doc_entry: docEntry,
        created_by: userId,
        department_id: department.id,
        department_source: department.source,
      },
    });
  } catch (error) {
    console.error(`Invoices: cannot record the creator of draft ${docEntry} (company ${companyId}). Was the 2026-12-22 script run?`, error);
  }
}
