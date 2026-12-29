import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../../lib/chat/http';
import { getInvoicesCompany, loginCompany } from '../../../../lib/invoices/access';
import { invoiceAssignee } from '../../../../lib/invoices/assignment';
import { invoiceAuthorizerEmails, INVOICE_DRAFT_OBJECT, PENDING_STATE } from '../../../../lib/invoices/authorization';
import {
  DuplicateCheckError,
  findDuplicateInvoice,
  InvoiceLockError,
  invoiceNumberLock,
  purchaseOrderLock,
  readOrderDrafts,
  withInvoiceCreationLock,
} from '../../../../lib/invoices/creationGuards';
import { resolveInvoiceDepartment } from '../../../../lib/invoices/department';
import { invoiceSapError } from '../../../../lib/invoices/draftCreate';
import { patchInvoiceDraft } from '../../../../lib/invoices/draftPatch';
import { notifyInvoiceAuthorizers } from '../../../../lib/invoices/drafts';
import { duplicateMessage, isOpenDocument } from '../../../../lib/invoices/duplicates';
import { draftQuantityError, orderLinesOfDraft, type DraftOrderLine } from '../../../../lib/invoices/orderQuantity';
import { sapGet, sapLogout, SapError } from '../../../../lib/sap/serviceLayer';

const REJECTED_STATE = 'NAD';

const conflict = (error: string) => NextResponse.json({ error }, { status: 409 });

/** Sends a not authorized invoice to authorize again, after the same checks of a new one. */
export async function POST(request: NextRequest) {
  const user = await resolveSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const companyId = Number(body?.companyId);
  const docEntry = Number(body?.docEntry);
  if (!Number.isInteger(companyId) || companyId <= 0 || !Number.isInteger(docEntry) || docEntry <= 0) {
    return NextResponse.json({ error: 'Falta la empresa o la factura.' }, { status: 400 });
  }
  const company = await getInvoicesCompany(user.email, companyId);
  if (!company) return NextResponse.json({ error: 'Sin acceso a esta empresa' }, { status: 403 });

  let sap;
  try {
    sap = await loginCompany(company);
  } catch (error) {
    console.error('SAP login error sending an invoice again:', error);
    return NextResponse.json({ error: 'No se pudo conectar con SAP. No se cambió nada.' }, { status: 502 });
  }

  try {
    const session = sap;
    const read = () => sapGet<Record<string, unknown>>(session, `Drafts(${docEntry})`);
    const first = await read();
    if (first.DocObjectCode !== INVOICE_DRAFT_OBJECT) return NextResponse.json({ error: 'Factura no encontrada.' }, { status: 404 });

    const cardCode = String(first.CardCode ?? '');
    const invoiceNumber = String(first.NumAtCard ?? '');
    const byOrder = orderLinesOfDraft(first.DocumentLines as DraftOrderLine[] | undefined);
    const locks = [
      invoiceNumberLock(companyId, cardCode, invoiceNumber),
      ...[...byOrder.keys()].sort((a, b) => a - b).map((entry) => purchaseOrderLock(companyId, entry)),
    ];
    return await withInvoiceCreationLock(locks, async () => {
      const draft = await read();
      if (String(draft.U_SEND_State ?? '').trim() !== REJECTED_STATE || !isOpenDocument(draft.DocumentStatus)) {
        return conflict('Solo se puede enviar de nuevo una factura no autorizada y abierta. Recarga la lista.');
      }
      const department = resolveInvoiceDepartment(draft, companyId);
      if (!department) return conflict('La factura no tiene departamento. Modifica el asignado antes de enviarla de nuevo.');

      const duplicate = await findDuplicateInvoice(session, cardCode, invoiceNumber);
      if (duplicate) return conflict(duplicateMessage(invoiceNumber, duplicate).replace('No se creó nada.', 'No se envió.'));

      for (const [orderEntry, quantities] of byOrder) {
        const [order, orderDrafts] = await Promise.all([
          sapGet<{ DocNum?: number; DocumentStatus?: string; DocumentLines?: { LineNum: number; RemainingOpenQuantity?: number }[] }>(
            session,
            `PurchaseOrders(${orderEntry})?$select=DocNum,DocumentStatus,DocumentLines`
          ),
          readOrderDrafts(session, companyId, orderEntry),
        ]);
        if (!isOpenDocument(order.DocumentStatus)) return conflict(`La orden de compra ${order.DocNum ?? orderEntry} ya está cerrada. No se envió.`);
        const error = draftQuantityError(quantities, order.DocumentLines ?? [], orderDrafts);
        if (error) return conflict(`${error} No se envió.`);
      }

      const { attachmentCleared } = await patchInvoiceDraft(session, docEntry, draft, { U_SEND_State: PENDING_STATE });
      notifyInvoiceAuthorizers(await invoiceAuthorizerEmails(companyId, department, invoiceAssignee(draft)), {
        companyId,
        docEntry,
        invoiceNumber,
        supplier: String(draft.CardName ?? cardCode),
        total: draft.DocTotal,
        creatorEmail: user.email,
      });
      return NextResponse.json({ ok: true, attachmentCleared });
    });
  } catch (error) {
    if (error instanceof InvoiceLockError) {
      return NextResponse.json({ error: error.message.replace('No se creó nada.', 'No se envió.') }, { status: error.busy ? 409 : 503 });
    }
    if (error instanceof DuplicateCheckError) {
      return NextResponse.json({ error: error.message.replace('No se creó nada.', 'No se envió.') }, { status: 502 });
    }
    if (error instanceof SapError) {
      if (error.status === 404) return NextResponse.json({ error: 'Factura no encontrada.' }, { status: 404 });
      if (error.status === 412) return conflict('La factura cambió al mismo tiempo. Ábrela de nuevo. No se envió.');
      console.error('SAP error sending an invoice again:', error.message);
      return NextResponse.json({ error: `${invoiceSapError(error)} No se envió.` }, { status: 502 });
    }
    console.error('Error sending an invoice again:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  } finally {
    await sapLogout(sap);
  }
}
