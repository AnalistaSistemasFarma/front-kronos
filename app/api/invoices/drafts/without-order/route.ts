import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionUser } from '../../../../../lib/chat/http';
import { getInvoicesCompany, loginCompany } from '../../../../../lib/invoices/access';
import { invoiceAuthorizerEmails, validateInvoiceAuthorizerChoice } from '../../../../../lib/invoices/authorization';
import {
  assigneeHeader,
  invoiceNumberError,
  invoicePdfError,
  notifyInvoiceAuthorizers,
  readInvoiceConfig,
  SAPSEND_AUTHORIZERS,
  SERIES_ERROR,
  uploadInvoicePdfs,
} from '../../../../../lib/invoices/drafts';
import {
  DuplicateCheckError,
  findDuplicateInvoice,
  InvoiceLockError,
  invoiceNumberLock,
  withInvoiceCreationLock,
} from '../../../../../lib/invoices/creationGuards';
import { assigneeIdError, hasAssigneeEmail, writableHeader } from '../../../../../lib/invoices/assigneeFields';
import { createInvoiceDraft, CreatorRecordError, invoiceSapError, recordCreatorOrUndo } from '../../../../../lib/invoices/draftCreate';
import { duplicateMessage } from '../../../../../lib/invoices/duplicates';
import { withWarehouse } from '../../../../../lib/invoices/warehouse';
import { uniqueSapFilename } from '../../../../../lib/purchases/attachments';
import { sanitizeLine, todayBogota } from '../../../../../lib/purchases/drafts';
import { sapLookups, validateLinesInSap } from '../../../../../lib/purchases/validateSap';
import { sapGet, sapLogout, sapPatch, sapUploadFiles, SapError } from '../../../../../lib/sap/serviceLayer';

const MAX_LINES = 100;
const COMMENTS_MAX = 199;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCIES = ['COP', 'USD'];

const SENT_FIELDS = [
  'ItemCode',
  'ItemDescription',
  'RequiredDate',
  'Currency',
  'TaxCode',
  'Quantity',
  'UnitPrice',
  'AccountCode',
  'CostingCode',
  'U_Dest_compra',
] as const;

const REQUIRED: Record<string, string> = {
  ItemCode: 'el artículo',
  ItemDescription: 'la descripción',
  TaxCode: 'el impuesto',
  AccountCode: 'la cuenta',
  CostingCode: 'la norma de reparto',
  Currency: 'la moneda',
};

type InvoiceLine = Partial<Record<(typeof SENT_FIELDS)[number], string | number>>;

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400 });
}

function parseLines(raw: FormDataEntryValue | null, today: string): InvoiceLine[] | string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(raw ?? ''));
  } catch {
    return 'Las líneas de la factura no son válidas.';
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return 'Agrega al menos un artículo.';
  if (parsed.length > MAX_LINES) return `La factura admite máximo ${MAX_LINES} líneas.`;

  const lines: InvoiceLine[] = [];
  for (const [i, item] of parsed.entries()) {
    const clean = sanitizeLine((item ?? {}) as Record<string, unknown>);
    const line: InvoiceLine = {};
    for (const f of SENT_FIELDS) {
      const v = clean[f];
      if (v !== undefined && v !== null && v !== '') line[f] = v;
    }
    line.RequiredDate ??= today;
    const label = `Línea ${i + 1}`;
    for (const [field, name] of Object.entries(REQUIRED)) {
      if (line[field as keyof InvoiceLine] === undefined) return `${label}: falta ${name}.`;
    }
    if (!CURRENCIES.includes(String(line.Currency))) return `${label}: la moneda debe ser COP o USD.`;
    if (!(Number(line.Quantity) > 0)) return `${label}: la cantidad debe ser mayor que cero.`;
    if (!(Number(line.UnitPrice) > 0)) return `${label}: el precio debe ser mayor que cero.`;
    if (String(line.ItemDescription).length > 199) return `${label}: la descripción admite máximo 199 caracteres.`;
    if (line.U_Dest_compra && String(line.U_Dest_compra).length > 100) {
      return `${label}: el destino admite máximo 100 caracteres.`;
    }
    if (!DATE_RE.test(String(line.RequiredDate))) return `${label}: la fecha no es válida.`;
    if (line.U_Dest_compra) line.U_Dest_compra = String(line.U_Dest_compra).toUpperCase();
    lines.push(line);
  }
  return lines;
}

export async function POST(request: NextRequest) {
  const user = await resolveSessionUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const form = await request.formData().catch(() => null);
  if (!form) return badRequest('Formulario inválido.');

  const today = todayBogota();
  const companyId = Number(form.get('companyId'));
  const cardCode = String(form.get('cardCode') ?? '').trim();
  const invoiceNumber = String(form.get('invoiceNumber') ?? '').trim();
  const comments = String(form.get('comments') ?? '')
    .trim()
    .toUpperCase();
  const files = form.getAll('files').filter((f): f is File => typeof f !== 'string');

  if (!Number.isInteger(companyId) || companyId <= 0) return badRequest('Falta la empresa.');
  if (!cardCode || cardCode.length > 50) return badRequest('Selecciona el proveedor.');
  const numberError = invoiceNumberError(invoiceNumber);
  if (numberError) return badRequest(numberError);
  if (!comments) return badRequest('Escribe un comentario para el aprobador.');
  if (comments.length > COMMENTS_MAX) return badRequest(`Los comentarios admiten máximo ${COMMENTS_MAX} caracteres.`);
  const lines = parseLines(form.get('lines'), today);
  if (typeof lines === 'string') return badRequest(lines);
  const pdfError = invoicePdfError(files);
  if (pdfError) return badRequest(pdfError);

  const company = await getInvoicesCompany(user.email, companyId);
  if (!company) return NextResponse.json({ error: 'Sin acceso a esta empresa' }, { status: 403 });

  const choice = await validateInvoiceAuthorizerChoice(
    companyId,
    form.get('authorizerId'),
    form.get('departmentId'),
    user.id
  );
  if (!choice.ok) return badRequest(choice.error);
  const department = choice.department;
  const assignee = choice.authorizer;

  let sap;
  try {
    sap = await loginCompany(company);
  } catch (error) {
    console.error('SAP login error creating a supplier invoice without order:', error);
    return NextResponse.json({ error: 'No se pudo conectar con SAP.' }, { status: 502 });
  }

  let folder: string | null = null;
  try {
    let supplier: { CardCode: string; CardName?: string; CardType?: string; Frozen?: string };
    try {
      supplier = await sapGet(
        sap,
        `BusinessPartners('${cardCode.replace(/'/g, "''")}')?$select=CardCode,CardName,CardType,Frozen`
      );
    } catch (error) {
      if (error instanceof SapError && error.status === 404) return badRequest('El proveedor no existe en SAP.');
      throw error;
    }
    if (supplier.CardType !== 'cSupplier') return badRequest('El socio de negocio elegido no es un proveedor.');
    if (supplier.Frozen === 'tYES') return badRequest('El proveedor está inactivo en SAP.');

    const withEmail = await hasAssigneeEmail(sap);
    const idError = assigneeIdError(assignee, withEmail);
    if (idError) return badRequest(`${idError} No se creó nada.`);

    // Before the PDF is uploaded: SAP would refuse a wrong code at the end, without saying which line.
    const lineErrors = await validateLinesInSap(lines, sapLookups(sap));
    if (lineErrors.length > 0) {
      const detail = lineErrors.map((e) => {
        const [, index, field] = /^DocumentLines\[(\d+)\]\.(\w+)$/.exec(e.field) ?? [];
        const code = index ? lines[Number(index)][field as keyof InvoiceLine] : '';
        return `Línea ${Number(index ?? 0) + 1}${code ? ` (${code})` : ''}: ${e.error}`;
      });
      return badRequest(`${detail.join(' ')} No se creó nada.`);
    }

    const sapSession = sap;
    return await withInvoiceCreationLock([invoiceNumberLock(companyId, supplier.CardCode, invoiceNumber)], async () => {
      const duplicate = await findDuplicateInvoice(sapSession, supplier.CardCode, invoiceNumber);
      if (duplicate) return NextResponse.json({ error: duplicateMessage(invoiceNumber, duplicate) }, { status: 409 });

      const config = await readInvoiceConfig(companyId);
      if (!config.ok) return NextResponse.json({ error: SERIES_ERROR }, { status: 500 });

      let invoiceLink: string | null = null;
      try {
        const uploaded = await uploadInvoicePdfs(`${invoiceNumber}_${supplier.CardCode}`, files);
        folder = uploaded.folder;
        invoiceLink = uploaded.link;
      } catch (error) {
        console.error('OneDrive error creating a supplier invoice without order:', error);
        return NextResponse.json(
          { error: 'No se pudo subir la factura a OneDrive. No se creó nada en SAP.' },
          { status: 502 }
        );
      }

      let attachmentEntry: number | undefined;
      try {
        const uniqueId = randomUUID().slice(0, 8);
        const parts = await Promise.all(
          files.map(async (f) => ({
            filename: uniqueSapFilename(f.name, uniqueId),
            contentType: 'application/pdf',
            data: Buffer.from(await f.arrayBuffer()),
          }))
        );
        const created = await sapUploadFiles<{ AbsoluteEntry: number }>(sapSession, 'Attachments2', parts, 'POST');
        attachmentEntry = Number(created?.AbsoluteEntry) > 0 ? Number(created?.AbsoluteEntry) : undefined;
      } catch (error) {
        console.warn('Invoices: SAP refused the invoice attachments; the draft goes without AttachmentEntry.', error);
      }

      const payload: Record<string, unknown> = {
        DocObjectCode: 'oPurchaseInvoices',
        U_SEND_State: 'LA',
        CardCode: supplier.CardCode,
        DocDueDate: today,
        RequriedDate: today,
        Comments: comments,
        U_SEND_InterComments: comments,
        JournalMemo: comments.slice(0, 50),
        ...writableHeader(assigneeHeader(department, assignee, assignee.sapsendDepartmentId), withEmail),
        NumAtCard: invoiceNumber,
        U_link_factura: invoiceLink ?? undefined, // english-check-ignore: SAP field name
        AttachmentEntry: attachmentEntry,
        DiscountPercent: 0,
        U_Autorizadores: SAPSEND_AUTHORIZERS, // english-check-ignore: SAP field name
        ...(config.series != null ? { Series: config.series } : {}),
        DocumentLines: withWarehouse(lines, config.warehouse),
      };

      const draft = await createInvoiceDraft(sapSession, payload);
      await recordCreatorOrUndo(sapSession, companyId, draft.DocEntry, user.id, department);

      try {
        await sapPatch(sapSession, `Drafts(${draft.DocEntry})`, {
          U_consecutivo_drive: `${draft.DocEntry}_${invoiceNumber}_${supplier.CardCode}`, // english-check-ignore: SAP field name
        });
      } catch (error) {
        console.error(`Invoices: draft ${draft.DocEntry} created but U_consecutivo_drive was not saved.`, error);
      }

      notifyInvoiceAuthorizers(
        await invoiceAuthorizerEmails(companyId, department, assignee),
        {
          companyId,
          docEntry: draft.DocEntry,
          invoiceNumber,
          supplier: supplier.CardName ?? supplier.CardCode,
          total: draft.DocTotal,
          creatorEmail: user.email,
        }
      );

      return NextResponse.json({ docEntry: draft.DocEntry });
    });
  } catch (error) {
    if (folder) console.error(`Invoices: the PDFs stay in OneDrive ${folder} without a SAP draft.`);
    if (error instanceof InvoiceLockError) {
      return NextResponse.json({ error: error.message }, { status: error.busy ? 409 : 503 });
    }
    if (error instanceof CreatorRecordError) return NextResponse.json({ error: error.message }, { status: 500 });
    if (error instanceof DuplicateCheckError) return NextResponse.json({ error: error.message }, { status: 502 });
    if (error instanceof SapError) {
      console.error('SAP error creating a supplier invoice without order:', error.message);
      return NextResponse.json({ error: invoiceSapError(error) }, { status: 502 });
    }
    console.error('Error creating a supplier invoice without order:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  } finally {
    await sapLogout(sap);
  }
}
