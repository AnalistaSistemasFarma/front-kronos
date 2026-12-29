import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../../lib/chat/http';
import { getInvoicesCompany, loginCompany } from '../../../../lib/invoices/access';
import { assigneeIdError, hasAssigneeEmail, writableHeader } from '../../../../lib/invoices/assigneeFields';
import { invoiceAssignee, isAssignedTo, reassignmentHeader, REASSIGNABLE_STATES } from '../../../../lib/invoices/assignment';
import {
  getInvoiceCreator,
  INVOICE_DRAFT_OBJECT,
  PENDING_STATE,
  validateInvoiceAuthorizerChoice,
} from '../../../../lib/invoices/authorization';
import { patchInvoiceDraft } from '../../../../lib/invoices/draftPatch';
import { notifyInvoiceAuthorizers } from '../../../../lib/invoices/drafts';
import { sapGet, sapLogout, SapError } from '../../../../lib/sap/serviceLayer';

/** Changes who authorizes an invoice draft. The purchase order is never touched. */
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

  const creator = await getInvoiceCreator(companyId, docEntry);
  const choice = await validateInvoiceAuthorizerChoice(companyId, body?.authorizerId, body?.departmentId, creator?.id ?? '');
  if (!choice.ok) return NextResponse.json({ error: choice.error.replace('No se creó nada.', 'No se cambió nada.') }, { status: 400 });

  let sap;
  try {
    sap = await loginCompany(company);
  } catch (error) {
    console.error('SAP login error changing the assignee of an invoice:', error);
    return NextResponse.json({ error: 'No se pudo conectar con SAP. No se cambió nada.' }, { status: 502 });
  }

  try {
    const draft = await sapGet<Record<string, unknown>>(sap, `Drafts(${docEntry})`);
    if (draft.DocObjectCode !== INVOICE_DRAFT_OBJECT) {
      return NextResponse.json({ error: 'Factura no encontrada.' }, { status: 404 });
    }
    const state = String(draft.U_SEND_State ?? '').trim();
    if (!REASSIGNABLE_STATES.includes(state)) {
      return NextResponse.json(
        { error: 'Solo se puede modificar el asignado de una factura pendiente o no autorizada.' },
        { status: 409 }
      );
    }

    const withEmail = await hasAssigneeEmail(sap);
    const idError = assigneeIdError(choice.authorizer, withEmail);
    if (idError) return NextResponse.json({ error: `${idError} No se cambió nada.` }, { status: 400 });

    const alreadyAssigned = isAssignedTo(invoiceAssignee(draft), choice.authorizer);
    const header = writableHeader(reassignmentHeader(choice.authorizer, choice.department.id), withEmail);
    const { attachmentCleared } = await patchInvoiceDraft(sap, docEntry, draft, header);

    if (state === PENDING_STATE && !alreadyAssigned) {
      notifyInvoiceAuthorizers([choice.authorizer.email], {
        companyId,
        docEntry,
        invoiceNumber: String(draft.NumAtCard ?? docEntry),
        supplier: String(draft.CardName ?? draft.CardCode ?? ''),
        total: draft.DocTotal,
        creatorEmail: user.email,
      });
    }
    return NextResponse.json({ ok: true, attachmentCleared });
  } catch (error) {
    if (error instanceof SapError) {
      if (error.status === 404) return NextResponse.json({ error: 'Factura no encontrada.' }, { status: 404 });
      if (error.status === 412) {
        return NextResponse.json({ error: 'La factura cambió al mismo tiempo. Ábrela de nuevo. No se cambió nada.' }, { status: 409 });
      }
      console.error('SAP error changing the assignee of an invoice:', error.message);
      return NextResponse.json({ error: `${error.friendly || error.message} No se cambió nada.` }, { status: 502 });
    }
    console.error('Error changing the assignee of an invoice:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  } finally {
    await sapLogout(sap);
  }
}
