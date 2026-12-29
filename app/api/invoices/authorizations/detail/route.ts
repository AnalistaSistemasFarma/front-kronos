import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../../../lib/chat/http';
import { attachmentName } from '../../../../../lib/invoices/access';
import {
  checkInvoiceAccess,
  departmentKey,
  invoiceCompanySap,
  invoiceDepartmentNames,
} from '../../../../../lib/invoices/authorization';
import { mimeFor } from '../../../../../lib/purchases/attachments';
import { prisma } from '../../../../../lib/prisma';
import { sapGet, sapGetBinary, sapLogout, SapError } from '../../../../../lib/sap/serviceLayer';

export async function GET(request: NextRequest) {
  try {
    const user = await resolveSessionUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const sp = new URL(request.url).searchParams;
    const companyId = Number(sp.get('companyId'));
    const docEntry = Number(sp.get('docEntry'));
    const lineParam = sp.get('line');
    const line = lineParam == null ? null : Number(lineParam);
    if (!Number.isInteger(companyId) || companyId <= 0 || !Number.isInteger(docEntry) || docEntry <= 0) {
      return NextResponse.json({ error: 'Falta companyId o docEntry' }, { status: 400 });
    }
    if (line != null && (!Number.isInteger(line) || line < 0)) {
      return NextResponse.json({ error: 'Línea de anexo inválida' }, { status: 400 });
    }

    const sap = await invoiceCompanySap(companyId);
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

      const access = await checkInvoiceAccess(user.id, companyId, draft);
      if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });

      const attachmentEntry = Number(draft.AttachmentEntry) || null;
      let attachmentLines: Record<string, unknown>[] = [];
      let attachmentsUnavailable = false;
      if (attachmentEntry) {
        try {
          const att = await sapGet<{ Attachments2_Lines?: Record<string, unknown>[] }>(sap, `Attachments2(${attachmentEntry})`);
          attachmentLines = att.Attachments2_Lines ?? [];
        } catch (error) {
          if (!(error instanceof SapError) || error.status === 401 || line != null) throw error;
          console.warn(`Invoices: cannot read attachment ${attachmentEntry} of draft ${docEntry}.`, error.friendly);
          attachmentsUnavailable = true;
        }
      }

      if (line != null) {
        const target = attachmentLines.find((l) => Number(l.LineNum) === line);
        if (!attachmentEntry || !target) return NextResponse.json({ error: 'Anexo no encontrado' }, { status: 404 });
        const name = attachmentName(target);
        const file = await sapGetBinary(
          sap,
          `Attachments2(${attachmentEntry})/$value?filename='${encodeURIComponent(name.replace(/'/g, "''"))}'`
        );
        const type = mimeFor(name);
        return new NextResponse(new Uint8Array(file.data), {
          headers: {
            'Content-Type': type !== 'application/octet-stream' ? type : file.contentType,
            'Content-Disposition': `${sp.get('download') === '1' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`,
            'Cache-Control': 'private, no-store',
          },
        });
      }

      const names = await invoiceDepartmentNames([access.department], companyId);
      const company = await prisma.company.findUnique({ where: { id_company: companyId }, select: { company: true } });
      const lines = ((draft.DocumentLines as Record<string, unknown>[] | undefined) ?? []).map((l) => ({
        lineNum: Number(l.LineNum),
        itemCode: l.ItemCode ?? '',
        description: l.ItemDescription ?? '',
        quantity: Number(l.Quantity ?? 0),
        unitPrice: Number(l.UnitPrice ?? l.Price ?? 0),
        currency: l.Currency ?? '',
        taxCode: l.TaxCode ?? '',
        taxTotal: Number(l.TaxTotal ?? 0),
        lineTotal: Number(l.LineTotal ?? 0),
        accountCode: l.AccountCode ?? '',
        costingCode: l.CostingCode ?? '',
        destination: l.U_Dest_compra ?? '',
        baseType: l.BaseType ?? null,
        baseEntry: l.BaseEntry ?? null,
      }));

      return NextResponse.json(
        {
          invoice: {
            companyId,
            company: company?.company ?? '',
            docEntry,
            docNum: draft.DocNum ?? null,
            state: draft.U_SEND_State ?? null,
            cardCode: draft.CardCode ?? '',
            cardName: draft.CardName ?? '',
            invoiceNumber: draft.NumAtCard ?? '',
            createdAt: draft.CreationDate ?? null,
            createdBy: access.creator?.name ?? access.creator?.email ?? null,
            assignedTo: access.assignee.name ?? access.assignee.email,
            comments: draft.Comments ?? '',
            approverComment: draft.U_SEND_InterComments ?? '',
            approvalTrace: draft.U_SEND_Transability ?? '',
            rejectionReason: draft.U_Motivo_Can_Solicitud ?? '', // english-check-ignore: SAP field name
            currency: draft.DocCurrency ?? '',
            rate: draft.DocRate ?? null,
            vatSum: Number(draft.VatSum ?? 0),
            total: Number(draft.DocTotal ?? 0),
            totalSys: Number(draft.DocTotalSys ?? 0),
            invoiceLink: draft.U_link_factura ?? null, // english-check-ignore: SAP field name
            consecutive: draft.U_consecutivo_drive ?? null, // english-check-ignore: SAP field name
            department: names.get(departmentKey(access.department)) ?? '',
            departmentSource: access.department?.source ?? null,
          },
          lines,
          attachments: attachmentLines.map((l) => ({
            line: Number(l.LineNum),
            name: attachmentName(l),
            date: l.AttachmentDate ?? null,
          })),
          attachmentsUnavailable,
          canDecide: access.canDecide,
          isCreator: access.isCreator,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) {
      return NextResponse.json({ error: error.friendly || error.message }, { status: 502 });
    }
    console.error('Error reading a supplier invoice for authorization:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
