import { NextResponse } from 'next/server';
import { prisma } from '../../../../../lib/prisma';
import { SGC_AUDIT_ACTIONS, writeSgcAudit } from '../../../../../lib/sgc/audit';
import { SGC_DOCUMENT_STATUS_LABELS, isSgcDocumentStatus } from '../../../../../lib/sgc/constants';
import { listMasterDocuments } from '../../../../../lib/sgc/db/documents';
import { filterMasterList } from '../../../../../lib/sgc/masterList';
import { buildMasterListPdf, buildMasterListXlsx, masterListExportFileName, parseMasterListExportQuery } from '../../../../../lib/sgc/masterListExport';
import { NO_STORE, companyAccess, errorResponse, getSgcRequestContext, jsonNoStore, parseCompanyParam } from '../../_lib/context';

export const dynamic = 'force-dynamic';

const CONTENT_TYPES = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
} as const;

/**
 * GET /api/sgc/master-list/export?company=<id>&format=xlsx|pdf[&status=&q=&processTypeId=&processId=&documentTypeId=]
 * Master list export (COD-10): same scope as GET /api/sgc/documents (company and
 * the person's permissions; only Quality may ask for other statuses) and the
 * same filters as the screen. Stamped with emission date/time and emitter, and
 * recorded in sgc.audit_log.
 */
export async function GET(request: Request) {
  try {
    const ctx = await getSgcRequestContext(request);
    if (ctx instanceof Response) return ctx;
    const idCompany = parseCompanyParam(request.url);
    if (!idCompany) return jsonNoStore({ error: 'Falta la empresa' }, 400);
    const access = companyAccess(ctx, idCompany);
    if (!access) return jsonNoStore({ error: 'Sin acceso al SGC de esta empresa' }, 403);
    const query = parseMasterListExportQuery(new URL(request.url).searchParams);
    if (!query.format) return jsonNoStore({ error: 'Formato inválido: use xlsx o pdf' }, 400);

    const all = await listMasterDocuments(prisma, access, ctx.subject, { status: query.status });
    const items = filterMasterList(all, query.filters);
    const [user, processType, process, documentType] = await Promise.all([
      prisma.user.findFirst({ where: { email: { equals: ctx.email } }, select: { name: true } }),
      query.filters.processTypeId ? prisma.sgcProcessType.findFirst({ where: { id_process_type: query.filters.processTypeId, id_company: idCompany }, select: { name: true } }) : null,
      query.filters.processId ? prisma.sgcProcessMap.findFirst({ where: { id_process_map: query.filters.processId, id_company: idCompany }, select: { name: true } }) : null,
      query.filters.documentTypeId ? prisma.sgcDocumentType.findFirst({ where: { id_document_type: query.filters.documentTypeId, id_company: idCompany }, select: { name: true } }) : null,
    ]);
    const statusLabel = !access.canQuality ? 'Vigente' : query.status === 'todos' ? 'Todos los estados' : isSgcDocumentStatus(query.status) ? SGC_DOCUMENT_STATUS_LABELS[query.status] : 'Vigente';
    const filtersText = [
      `Estado: ${statusLabel}`,
      query.filters.q ? `Búsqueda: ${query.filters.q}` : null,
      processType ? `Tipo de proceso: ${processType.name}` : null,
      process ? `Proceso: ${process.name}` : null,
      documentType ? `Tipo documental: ${documentType.name}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    const emittedAt = new Date();
    const emittedBy = user?.name ? `${user.name} (${ctx.email})` : ctx.email;
    const meta = { companyName: access.companyName, emittedAt, emittedBy, filtersText };
    const bytes = query.format === 'xlsx' ? await buildMasterListXlsx(meta, items) : await buildMasterListPdf(meta, items);
    const fileName = masterListExportFileName(query.format, emittedAt);

    await writeSgcAudit(prisma, {
      idCompany,
      actorEmail: ctx.email,
      action: SGC_AUDIT_ACTIONS.listadoMaestroExportado,
      entity: 'master_list',
      entityId: idCompany,
      after: { format: query.format, documents: items.length, filters: filtersText, emittedAt: emittedAt.toISOString(), fileName },
      detail: `Listado maestro exportado en ${query.format.toUpperCase()} (${items.length} documentos). ${filtersText}`,
      ip: ctx.actor.ip,
      userAgent: ctx.actor.userAgent,
    });

    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: { ...NO_STORE, 'Content-Type': CONTENT_TYPES[query.format], 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}` },
    });
  } catch (error) {
    return errorResponse(error, 'listado-maestro:exportar');
  }
}
