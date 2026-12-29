import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../../../lib/chat/http';
import { emailAccounting } from '../../../../../lib/invoices/accountingEmail';
import { approvalTrace, commentError, rejectionReason, rejectionTrace } from '../../../../../lib/invoices/approval';
import {
  checkInvoiceAccess,
  getInvoiceCompanyScope,
  invoiceCompanySap,
  PENDING_STATE,
} from '../../../../../lib/invoices/authorization';
import { invoiceSapError } from '../../../../../lib/invoices/draftCreate';
import { patchInvoiceDraft } from '../../../../../lib/invoices/draftPatch';
import { formatMoney } from '../../../../../lib/invoices/drafts';
import { createAndSendNotifications } from '../../../../../lib/notifications.js';
import { fireAndForgetNotification } from '../../../../../lib/notificationEvents';
import { prisma } from '../../../../../lib/prisma';
import { sapGet, sapLogout, SapError } from '../../../../../lib/sap/serviceLayer';

const notify = createAndSendNotifications as unknown as (
  emails: string[],
  payload: { title: string; body: string; url?: string; tag?: string }
) => Promise<unknown>;

const STATE_LABEL: Record<string, string> = { A: 'autorizada', NAD: 'no autorizada', B: 'en borrador' };

export async function POST(request: NextRequest) {
  const user = await resolveSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const companyId = Number(body?.companyId);
  const docEntry = Number(body?.docEntry);
  const action = body?.action;
  const comment = typeof body?.comment === 'string' ? body.comment : '';
  if (!Number.isInteger(companyId) || companyId <= 0 || !Number.isInteger(docEntry) || docEntry <= 0) {
    return NextResponse.json({ error: 'Falta la empresa o la factura.' }, { status: 400 });
  }
  if (action !== 'authorize' && action !== 'reject') {
    return NextResponse.json({ error: 'Acción inválida.' }, { status: 400 });
  }
  if (action === 'reject' && !rejectionReason(comment)) {
    return NextResponse.json({ error: 'Escribe el motivo para no autorizar la factura.' }, { status: 400 });
  }

  const tooLong = commentError(comment);
  if (tooLong) return NextResponse.json({ error: `${tooLong} No se cambió nada.` }, { status: 400 });

  // Cheap check before connecting to SAP; the full rule runs again with the draft.
  if (!(await getInvoiceCompanyScope(user.id, companyId))) {
    return NextResponse.json({ error: 'No tienes el permiso de autorizar facturas en esta empresa.' }, { status: 403 });
  }

  let sap;
  try {
    sap = await invoiceCompanySap(companyId);
  } catch (error) {
    console.error('SAP login error deciding a supplier invoice:', error);
    return NextResponse.json({ error: 'No se pudo conectar con SAP. No se cambió nada.' }, { status: 502 });
  }

  try {
    let draft: Record<string, unknown>;
    try {
      draft = await sapGet<Record<string, unknown>>(sap, `Drafts(${docEntry})`);
    } catch (error) {
      if (error instanceof SapError && error.status === 404) {
        return NextResponse.json({ error: 'Factura no encontrada.' }, { status: 404 });
      }
      throw error;
    }

    const state = String(draft.U_SEND_State ?? '').trim();
    if (state !== PENDING_STATE) {
      const label = STATE_LABEL[state] ?? (state ? `en estado ${state}` : 'sin estado');
      return NextResponse.json({ error: `La factura ya no está pendiente: está ${label}. Recarga la lista.` }, { status: 409 });
    }

    const access = await checkInvoiceAccess(user.id, companyId, draft);
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
    if (access.isCreator) {
      return NextResponse.json({ error: 'No puedes autorizar una factura que tú creaste.' }, { status: 403 });
    }

    if (!draft['odata.etag']) console.warn(`Invoice decision: SAP sent no ETag for draft ${docEntry} (company ${companyId}).`);

    const person = await prisma.user.findUnique({ where: { id: user.id }, select: { name: true } });
    const name = person?.name || user.email;
    const patch =
      action === 'authorize'
        ? { U_SEND_State: 'A', U_SEND_Transability: approvalTrace(name, comment) }
        : { U_SEND_State: 'NAD', U_Motivo_Can_Solicitud: rejectionTrace(name, comment) }; // english-check-ignore: SAP field name

    let attachmentCleared = false;
    try {
      ({ attachmentCleared } = await patchInvoiceDraft(sap, docEntry, draft, patch));
    } catch (error) {
      if (error instanceof SapError && error.status === 412) {
        return NextResponse.json(
          { error: 'Otra persona decidió esta factura al mismo tiempo. Recarga la lista.' },
          { status: 409 }
        );
      }
      throw error;
    }

    emailAccounting(companyId, draft, { kind: action === 'authorize' ? 'authorized' : 'rejected', person: name, comment });

    const creatorEmail = access.creator?.email;
    if (creatorEmail && creatorEmail.toLowerCase() !== user.email.toLowerCase()) {
      const authorized = action === 'authorize';
      fireAndForgetNotification(
        notify([creatorEmail], {
          title: authorized ? 'Factura autorizada' : 'Factura no autorizada',
          body: `Factura ${String(draft.NumAtCard ?? docEntry)} · ${String(draft.CardName ?? draft.CardCode ?? '')} · Valor ${formatMoney(
            draft.DocTotal
          )}${authorized ? '' : ` · Motivo: ${rejectionReason(comment)}`}`,
          url: '/process/invoices',
          tag: `invoice-decision-${companyId}-${docEntry}`,
        })
      );
    }

    return NextResponse.json({ ok: true, state: patch.U_SEND_State, attachmentCleared });
  } catch (error) {
    if (error instanceof SapError) {
      console.error('SAP error deciding a supplier invoice:', error.message);
      return NextResponse.json({ error: `${invoiceSapError(error)} No se cambió nada.` }, { status: 502 });
    }
    console.error('Error deciding a supplier invoice:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  } finally {
    await sapLogout(sap);
  }
}
