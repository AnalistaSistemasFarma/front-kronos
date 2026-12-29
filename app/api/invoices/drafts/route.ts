import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../../lib/chat/http';
import { getInvoicesCompany, loginCompany } from '../../../../lib/invoices/access';
import { invoiceAuthorizerEmails } from '../../../../lib/invoices/authorization';
import { hasAssigneeEmail, writableHeader } from '../../../../lib/invoices/assigneeFields';
import { invoiceAssignee } from '../../../../lib/invoices/assignment';
import { resolveInvoiceDepartment } from '../../../../lib/invoices/department';
import {
  DuplicateCheckError,
  findDuplicateInvoice,
  InvoiceLockError,
  invoiceNumberLock,
  purchaseOrderLock,
  readOrderDrafts,
  withInvoiceCreationLock,
} from '../../../../lib/invoices/creationGuards';
import { isAttachmentRefusal } from '../../../../lib/invoices/draftPatch';
import { duplicateMessage } from '../../../../lib/invoices/duplicates';
import {
  pendingByLine,
  QUANTITY_CHECK_ERROR,
  quantityError,
  type OrderDrafts,
} from '../../../../lib/invoices/orderQuantity';
import {
  assigneeHeader,
  invoiceNumberError,
  invoicePdfError,
  notifyInvoiceAuthorizers,
  readInvoiceConfig,
  recordInvoiceDraft,
  SAPSEND_AUTHORIZERS,
  SERIES_ERROR,
  uploadInvoicePdfs,
} from '../../../../lib/invoices/drafts';
import { todayBogota } from '../../../../lib/purchases/drafts';
import { sapGet, sapLogout, sapPost, SapError } from '../../../../lib/sap/serviceLayer';

const PURCHASE_ORDER_OBJECT = 22;

interface OrderLine {
  LineNum: number;
  LineStatus?: string;
  RemainingOpenQuantity?: number;
}

interface PurchaseOrder {
  DocEntry: number;
  DocNum: number;
  DocumentStatus?: string;
  CardCode: string;
  CardName?: string;
  Comments?: string | null;
  DocDueDate?: string | null;
  RequriedDate?: string | null;
  ControlAccount?: string | null;
  AttachmentEntry?: number | null;
  U_SEND_Ane?: string | null;
  U_SL_Dep?: string | null;
  U_SEND_Dep?: string | number | null;
  U_SEND_UserId?: number | string | null;
  U_SEND_UserName?: string | null;
  U_SEND_UserEmail?: string | null;
  DocumentLines?: OrderLine[];
}

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400 });
}

function parseLines(raw: FormDataEntryValue | null): { lineNum: number; quantity: number }[] | null {
  try {
    const parsed = JSON.parse(String(raw ?? ''));
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const lines = parsed.map((l) => ({
      lineNum: Number(l?.lineNum),
      quantity: Number(l?.quantity),
    }));
    const unique = new Set(lines.map((l) => l.lineNum));
    if (unique.size !== lines.length) return null;
    if (lines.some((l) => !Number.isInteger(l.lineNum) || l.lineNum < 0 || !Number.isFinite(l.quantity))) return null;
    return lines;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  const user = await resolveSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const form = await request.formData().catch(() => null);
  if (!form) return badRequest('Formulario inválido.');

  const companyId = Number(form.get('companyId'));
  const orderDocEntry = Number(form.get('orderDocEntry'));
  const invoiceNumber = String(form.get('invoiceNumber') ?? '').trim();
  const comments = String(form.get('comments') ?? '').trim();
  const lines = parseLines(form.get('lines'));
  const files = form.getAll('files').filter((f): f is File => typeof f !== 'string');

  if (!Number.isInteger(companyId) || !Number.isInteger(orderDocEntry) || orderDocEntry <= 0) {
    return badRequest('Faltan la empresa o la orden de compra.');
  }
  const numberError = invoiceNumberError(invoiceNumber);
  if (numberError) return badRequest(numberError);
  if (comments.length > 254) return badRequest('Los comentarios admiten máximo 254 caracteres.');
  if (!lines) return badRequest('Selecciona al menos una línea para facturar.');

  const pdfError = invoicePdfError(files);
  if (pdfError) return badRequest(pdfError);

  const company = await getInvoicesCompany(user.email, companyId);
  if (!company) return NextResponse.json({ error: 'Sin acceso a esta empresa' }, { status: 403 });

  let sap;
  try {
    sap = await loginCompany(company);
  } catch (error) {
    console.error('SAP login error creating a supplier invoice:', error);
    return NextResponse.json({ error: 'No se pudo conectar con SAP.' }, { status: 502 });
  }

  let folder: string | null = null;
  try {
    let order: PurchaseOrder;
    try {
      order = await sapGet<PurchaseOrder>(sap, `PurchaseOrders(${orderDocEntry})`);
    } catch (error) {
      if (error instanceof SapError && error.status === 404) {
        return NextResponse.json({ error: 'La orden de compra no existe.' }, { status: 404 });
      }
      throw error;
    }
    if (order.DocumentStatus && order.DocumentStatus !== 'bost_Open') {
      return badRequest('La orden de compra ya está cerrada.');
    }
    const department = resolveInvoiceDepartment(order);
    if (!department) return badRequest('La orden de compra no tiene departamento. No se creó nada.');

    const notPositive = lines.find((l) => !(l.quantity > 0));
    if (notPositive) return badRequest(`La línea ${notPositive.lineNum + 1} debe tener una cantidad mayor que cero.`);

    const sapSession = sap;
    return await withInvoiceCreationLock(
      [invoiceNumberLock(companyId, order.CardCode, invoiceNumber), purchaseOrderLock(companyId, orderDocEntry)],
      async () => {
        const duplicate = await findDuplicateInvoice(sapSession, order.CardCode, invoiceNumber);
        if (duplicate) return NextResponse.json({ error: duplicateMessage(invoiceNumber, duplicate) }, { status: 409 });

        let orderDrafts: OrderDrafts;
        try {
          [order, orderDrafts] = await Promise.all([
            sapGet<PurchaseOrder>(sapSession, `PurchaseOrders(${orderDocEntry})`),
            readOrderDrafts(sapSession, companyId, orderDocEntry),
          ]);
        } catch (error) {
          console.error(`Invoices: cannot read order ${orderDocEntry} to check the available quantity.`, error);
          return NextResponse.json({ error: QUANTITY_CHECK_ERROR }, { status: 502 });
        }
        if (order.DocumentStatus && order.DocumentStatus !== 'bost_Open') {
          return badRequest('La orden de compra ya está cerrada.');
        }
        const pending = pendingByLine(orderDrafts);
        const orderLines = new Map((order.DocumentLines ?? []).map((l) => [Number(l.LineNum), l]));
        for (const line of lines) {
          const orderLine = orderLines.get(line.lineNum);
          const label = `La línea ${line.lineNum + 1}`;
          if (!orderLine) return badRequest(`${label} no existe en la orden.`);
          if (orderLine.LineStatus === 'bost_Close') return badRequest(`${label} está cerrada.`);
          const error = quantityError(
            line.lineNum,
            Number(orderLine.RemainingOpenQuantity ?? 0),
            pending.get(line.lineNum) ?? 0,
            line.quantity
          );
          if (error) return badRequest(error);
        }

        const consecutive = `${order.DocNum}_${invoiceNumber}_${order.CardCode}`;

        const seriesRead = await readInvoiceConfig(companyId);
        if (!seriesRead.ok) return NextResponse.json({ error: SERIES_ERROR }, { status: 500 });
        const series = seriesRead.series;

        let invoiceLink: string | null = null;
        try {
          const uploaded = await uploadInvoicePdfs(consecutive, files);
          folder = uploaded.folder;
          invoiceLink = uploaded.link;
        } catch (error) {
          console.error('OneDrive error creating a supplier invoice:', error);
          return NextResponse.json(
            {
              error: 'No se pudo subir la factura a OneDrive. No se creó nada en SAP.',
            },
            { status: 502 }
          );
        }

        let attachmentEntry: number | undefined =
          Number(order.AttachmentEntry) > 0 ? Number(order.AttachmentEntry) : undefined;
        if (attachmentEntry != null) {
          try {
            await sapGet(sapSession, `Attachments2(${attachmentEntry})?$select=AbsoluteEntry`);
          } catch (error) {
            console.warn(
              `Invoices: order ${order.DocEntry} has an invalid AttachmentEntry ${attachmentEntry}; the draft goes without it.`,
              error
            );
            attachmentEntry = undefined;
          }
        }

        // The owner of the order authorizes its invoice.
        const assignee = invoiceAssignee(order);
        const today = todayBogota();
        const payload: Record<string, unknown> = {
          DocObjectCode: 'oPurchaseInvoices',
          U_SEND_State: 'LA',
          CardCode: order.CardCode,
          ControlAccount: order.ControlAccount ?? undefined,
          Comments: order.Comments ?? undefined,
          JournalMemo: order.Comments ? String(order.Comments).slice(0, 50) : undefined,
          DocDueDate: order.DocDueDate ?? undefined,
          RequriedDate: order.RequriedDate ?? undefined,
          AttachmentEntry: attachmentEntry,
          U_SEND_Ane: order.U_SEND_Ane ?? undefined,
          ...writableHeader(assigneeHeader(department, assignee), await hasAssigneeEmail(sapSession)),
          U_SEND_InterComments: comments || undefined,
          U_link_factura: invoiceLink ?? undefined, // english-check-ignore: SAP field name
          U_consecutivo_drive: consecutive, // english-check-ignore: SAP field name
          NumAtCard: invoiceNumber,
          DiscountPercent: 0,
          U_Autorizadores: SAPSEND_AUTHORIZERS, // english-check-ignore: SAP field name
          ...(series != null ? { Series: series } : {}),
          DocumentLines: lines.map((line) => ({
            BaseType: PURCHASE_ORDER_OBJECT,
            BaseEntry: order.DocEntry,
            BaseLine: line.lineNum,
            Quantity: line.quantity,
            RequiredDate: today,
          })),
        };

        let draft: { DocEntry: number; DocTotal?: number };
        try {
          draft = await sapPost<{ DocEntry: number; DocTotal?: number }>(sapSession, 'Drafts', payload);
        } catch (error) {
          const aboutAttachment = error instanceof SapError && (isAttachmentRefusal(error) || /attach/i.test(error.message));
          if (!aboutAttachment || payload.AttachmentEntry == null) throw error;
          console.warn(
            `Invoices: SAP refused AttachmentEntry ${String(payload.AttachmentEntry)}; retrying without it.`,
            error.message
          );
          delete payload.AttachmentEntry;
          draft = await sapPost<{ DocEntry: number; DocTotal?: number }>(sapSession, 'Drafts', payload);
        }

        await recordInvoiceDraft(companyId, draft.DocEntry, user.id, department);
        notifyInvoiceAuthorizers(
          await invoiceAuthorizerEmails(companyId, department, assignee),
          {
            companyId,
            docEntry: draft.DocEntry,
            invoiceNumber,
            supplier: order.CardName ?? order.CardCode,
            total: draft.DocTotal,
            creatorEmail: user.email,
          }
        );

        return NextResponse.json({ docEntry: draft.DocEntry });
      }
    );
  } catch (error) {
    if (folder) console.error(`Invoices: the PDFs stay in OneDrive ${folder} without a SAP draft.`);
    if (error instanceof InvoiceLockError) {
      return NextResponse.json({ error: error.message }, { status: error.busy ? 409 : 503 });
    }
    if (error instanceof DuplicateCheckError) return NextResponse.json({ error: error.message }, { status: 502 });
    if (error instanceof SapError) {
      console.error('SAP error creating a supplier invoice:', error.message);
      return NextResponse.json({ error: error.friendly || error.message }, { status: 502 });
    }
    console.error('Error creating a supplier invoice:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  } finally {
    await sapLogout(sap);
  }
}
