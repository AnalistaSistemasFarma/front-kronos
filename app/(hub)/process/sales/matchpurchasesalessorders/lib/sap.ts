import 'server-only';
import { prisma } from '@/lib/prisma';
import { SapError, sapGet, sapGetAll, sapGetBinary, sapLogin, sapLogout, type SapSession } from '@/lib/sap/serviceLayer';
import {
  EXTERNAL_COMPANIES,
  type MatchAttachment,
  type MatchOrderDetail,
  type MatchOrderRow,
  type MatchOrdersPage,
  type SapDocument,
} from '../types';
import {
  attachmentFileName,
  attachmentFilePath,
  attachmentsPath,
  chunk,
  purchaseOrderAttachmentEntryPath,
  companyKeyword,
  extractOcNumbers,
  mapStatus,
  numAtCardMatches,
  PAGE_SIZE,
  purchaseOrderDetailPath,
  purchaseOrdersPath,
  salesOrderByDocNumPath,
  salesOrdersByOcPath,
  salesOrdersDetailPath,
  externalSalesOrdersPath,
  toExternalSalesRow,
  toMatchRow,
} from './queries';

export interface SapEndpointCreds {
  baseUrl: string;
  username: string;
  password: string;
  companyDB: string;
}

export interface MatchCompany {
  id: number;
  name: string;
  keyword: string;
  endpoint: SapEndpointCreds | null;
  external?: boolean;
}

export async function getMatchCompanies(ids: number[]): Promise<Map<number, MatchCompany>> {
  const companies = await prisma.company.findMany({
    where: { id_company: { in: ids.filter((id) => id > 0) } },
    select: { id_company: true, company: true, sap_endpoints: true },
  });
  const out = new Map<number, MatchCompany>();
  for (const e of EXTERNAL_COMPANIES) {
    if (ids.includes(e.id)) {
      out.set(e.id, { id: e.id, name: e.name, keyword: companyKeyword(e.name), endpoint: null, external: true });
    }
  }
  for (const c of companies) {
    const ep = c.sap_endpoints.find((e) => e.is_active) ?? c.sap_endpoints[0] ?? null;
    out.set(c.id_company, {
      id: c.id_company,
      name: c.company,
      keyword: companyKeyword(c.company),
      endpoint:
        ep && ep.base_url
          ? {
              baseUrl: ep.base_url,
              username: ep.username ?? '',
              password: ep.password ?? '',
              companyDB: ep.client ?? '',
            }
          : null,
    });
  }
  return out;
}

export async function withSapSession<T>(ep: SapEndpointCreds, fn: (s: SapSession) => Promise<T>): Promise<T> {
  const session = await sapLogin(ep);
  try {
    return await fn(session);
  } finally {
    await sapLogout(session);
  }
}

export interface MatchSearchParams {
  supplierId: number;
  clientIds: number[];
  purchaseOrderId?: string;
  salesOrderId?: string;
  purchaseStatus?: string;
  salesStatus?: string;
  hasSalesOrder?: string;
  dateFrom?: string;
  dateTo?: string;
  skip: number;
}

export class MatchConfigError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.status = status;
  }
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Error desconocido');

const EMPTY_PAGE: MatchOrdersPage = { rows: [], total: 0, hasMore: false, nextSkip: null, scanned: 0, warnings: [] };

const MAX_BATCHES = 10;

export async function searchMatchOrders(p: MatchSearchParams): Promise<MatchOrdersPage> {
  const companies = await getMatchCompanies([p.supplierId, ...p.clientIds]);
  const supplier = companies.get(p.supplierId);
  if (!supplier) throw new MatchConfigError('La empresa cliente no existe.', 400);

  const clients = p.clientIds
    .map((id) => companies.get(id))
    .filter((c): c is MatchCompany => Boolean(c) && !c!.external);
  if (clients.length === 0) throw new MatchConfigError('Ninguna empresa proveedor es válida.', 400);

  if (supplier.external) return searchExternalCustomerOrders(p, supplier, clients);
  if (!supplier.endpoint) throw new MatchConfigError(`${supplier.name} no tiene un endpoint SAP configurado.`);

  const warnings: string[] = [];
  const unavailable = new Set<number>();
  for (const c of clients) {
    if (!c.endpoint) {
      unavailable.add(c.id);
      warnings.push(`${c.name} no tiene un endpoint SAP configurado: no se pueden consultar sus órdenes de venta.`);
    }
  }

  let reverseDocNums: number[] | undefined;
  const salesOrderId = (p.salesOrderId ?? '').trim();
  if (/^\d{1,9}$/.test(salesOrderId)) {
    const found = await Promise.all(
      clients
        .filter((c) => c.endpoint)
        .map(async (c) => {
          try {
            return await withSapSession(c.endpoint!, async (s) => {
              const data = await sapGet<{ value?: SapDocument[] }>(
                s,
                salesOrderByDocNumPath(Number(salesOrderId), supplier.keyword)
              );
              return (data.value ?? []).flatMap((so) => extractOcNumbers(so.NumAtCard));
            });
          } catch (err) {
            warnings.push(`No se pudo buscar la OV ${salesOrderId} en ${c.name}: ${errorText(err)}`);
            return [];
          }
        })
    );
    reverseDocNums = [...new Set(found.flat())];
    if (reverseDocNums.length === 0) return { ...EMPTY_PAGE, warnings };
  }

  const clientOf = (po: SapDocument) => {
    const cardName = String(po.CardName ?? '').toUpperCase();
    return clients.find((c) => cardName.includes(c.keyword.toUpperCase())) ?? null;
  };

  const postFilter = Boolean(p.salesStatus) || p.hasSalesOrder === 'si' || p.hasSalesOrder === 'no';
  const keep = (r: MatchOrderRow) => {
    if (p.salesStatus && !r.sales_orders.some((so) => mapStatus(so.DocumentStatus, so.Cancelled) === p.salesStatus)) {
      return false;
    }
    if (p.hasSalesOrder === 'si' && r.sales_orders_count === 0) return false;
    if (p.hasSalesOrder === 'no' && (r.sales_orders_count > 0 || r.sales_lookup_failed)) return false;
    return true;
  };

  const clientSessions = new Map<number, SapSession>();
  const clientSession = async (c: MatchCompany) => {
    let s = clientSessions.get(c.id);
    if (!s) {
      s = await sapLogin(c.endpoint!);
      clientSessions.set(c.id, s);
    }
    return s;
  };

  const salesFor = async (purchaseOrders: SapDocument[]) => {
    const byClient = new Map<number, SapDocument[]>();
    for (const po of purchaseOrders) {
      const c = clientOf(po);
      if (c && c.endpoint && !unavailable.has(c.id)) byClient.set(c.id, [...(byClient.get(c.id) ?? []), po]);
    }
    const salesByPo = new Map<number, SapDocument[]>();
    await Promise.all(
      [...byClient.entries()].map(async ([clientId, pos]) => {
        const client = clients.find((c) => c.id === clientId)!;
        try {
          const s = await clientSession(client);
          const docNums = pos.map((po) => Number(po.DocNum)).filter(Number.isFinite);
          for (const part of chunk(docNums)) {
            const orders = await sapGetAll<SapDocument>(s, salesOrdersByOcPath(part, supplier.keyword), { cap: 2000 });
            for (const docNum of part) {
              const matches = orders.filter((o) => numAtCardMatches(o.NumAtCard, docNum));
              if (matches.length) salesByPo.set(docNum, matches);
            }
          }
        } catch (err) {
          unavailable.add(clientId);
          warnings.push(`No se pudieron consultar las órdenes de venta en ${client.name}: ${errorText(err)}`);
        }
      })
    );
    return salesByPo;
  };

  const rows: MatchOrderRow[] = [];
  const startSkip = Math.max(0, Math.trunc(p.skip) || 0);
  let cursor = startSkip;
  let total: number | null = null;
  let reachedEnd = false;

  try {
    await withSapSession(supplier.endpoint, async (supplierSession) => {
      for (let batch = 0; batch < (postFilter ? MAX_BATCHES : 1); batch++) {
        const poPage = await sapGet<{ value?: SapDocument[]; 'odata.count'?: string | number }>(
          supplierSession,
          purchaseOrdersPath({
            clientKeywords: clients.map((c) => c.keyword),
            purchaseOrderId: p.purchaseOrderId,
            docNums: reverseDocNums,
            status: p.purchaseStatus,
            dateFrom: p.dateFrom,
            dateTo: p.dateTo,
            skip: cursor,
          }),
          { Prefer: `odata.maxpagesize=${PAGE_SIZE}` }
        );
        const purchaseOrders = poPage.value ?? [];
        const rawCount = poPage['odata.count'];
        if (rawCount !== undefined && rawCount !== null && Number.isFinite(Number(rawCount))) total = Number(rawCount);

        const batchStart = cursor;
        const salesByPo = await salesFor(purchaseOrders);
        for (const po of purchaseOrders) {
          cursor++;
          const client = clientOf(po);
          const row = toMatchRow(
            po,
            supplier.name,
            client?.name ?? String(po.CardName ?? ''),
            salesByPo.get(Number(po.DocNum)) ?? [],
            client ? unavailable.has(client.id) : false,
            { supplier: supplier.id, client: client?.id ?? null }
          );
          if (keep(row)) rows.push(row);
          if (rows.length === PAGE_SIZE) break;
        }

        const lastBatch = purchaseOrders.length < PAGE_SIZE || (total !== null && batchStart + purchaseOrders.length >= total);
        const consumedBatch = cursor === batchStart + purchaseOrders.length;
        if (lastBatch && consumedBatch) {
          reachedEnd = true;
          break;
        }
        if (rows.length === PAGE_SIZE) break;
      }
    });
  } finally {
    await Promise.all([...clientSessions.values()].map((s) => sapLogout(s).catch(() => undefined)));
  }

  return {
    rows,
    total: postFilter ? null : total,
    hasMore: !reachedEnd,
    nextSkip: reachedEnd ? null : cursor,
    scanned: cursor - startSkip,
    warnings: [...new Set(warnings)],
  };
}

async function searchExternalCustomerOrders(
  p: MatchSearchParams,
  customer: MatchCompany,
  providers: MatchCompany[]
): Promise<MatchOrdersPage> {
  const warnings: string[] = [];
  if (p.purchaseStatus) {
    warnings.push(`El estado de la orden de compra no aplica a ${customer.name}: su OC está en su propio sistema.`);
  }
  if (p.hasSalesOrder === 'no') return { ...EMPTY_PAGE, warnings };

  for (const c of providers) {
    if (!c.endpoint) warnings.push(`${c.name} no tiene un endpoint SAP configurado: no se pueden consultar sus órdenes de venta.`);
  }
  const usable = providers.filter((c) => c.endpoint);
  if (usable.length === 0) return { ...EMPTY_PAGE, warnings };

  const skip = Math.max(0, Math.trunc(p.skip) || 0);
  const rows: MatchOrderRow[] = [];
  let offset = 0;
  let total = 0;

  for (const provider of usable) {
    try {
      await withSapSession(provider.endpoint!, async (s) => {
        const need = PAGE_SIZE - rows.length;
        const localSkip = Math.max(0, skip + rows.length - offset);
        const top = need > 0 ? need : 1;
        const data = await sapGet<{ value?: SapDocument[]; 'odata.count'?: string | number }>(
          s,
          externalSalesOrdersPath({
            customerKeyword: customer.keyword,
            salesOrderId: p.salesOrderId,
            purchaseOrderRef: p.purchaseOrderId,
            status: p.salesStatus,
            dateFrom: p.dateFrom,
            dateTo: p.dateTo,
            skip: need > 0 ? localSkip : 0,
            top,
          }),
          { Prefer: `odata.maxpagesize=${PAGE_SIZE}` }
        );
        const value = data.value ?? [];
        const rawCount = Number(data['odata.count']);
        const count = Number.isFinite(rawCount) ? rawCount : (need > 0 ? localSkip : 0) + value.length;
        if (need > 0) {
          for (const so of value.slice(0, need)) {
            rows.push(
              toExternalSalesRow(so, { id: provider.id, name: provider.name }, { id: customer.id, name: customer.name })
            );
          }
        }
        offset += count;
        total += count;
      });
    } catch (err) {
      warnings.push(`No se pudieron consultar las órdenes de venta de ${provider.name}: ${errorText(err)}`);
    }
  }

  const next = skip + rows.length;
  const hasMore = next < total;
  return {
    rows,
    total,
    hasMore,
    nextSkip: hasMore ? next : null,
    scanned: rows.length,
    warnings: [...new Set(warnings)],
  };
}

async function supplierEndpoint(supplierId: number): Promise<{ name: string; endpoint: SapEndpointCreds }> {
  const supplier = (await getMatchCompanies([supplierId])).get(supplierId);
  if (!supplier) throw new MatchConfigError('La empresa proveedor no existe.', 400);
  if (!supplier.endpoint) throw new MatchConfigError(`${supplier.name} no tiene un endpoint SAP configurado.`);
  return { name: supplier.name, endpoint: supplier.endpoint };
}

type AttachmentLine = Record<string, unknown>;

async function purchaseOrderAttachments(
  s: SapSession,
  docEntry: number
): Promise<{ attachmentEntry: number | null; lines: AttachmentLine[] }> {
  const po = await sapGet<{ AttachmentEntry?: number | null }>(s, purchaseOrderAttachmentEntryPath(docEntry));
  const attachmentEntry = Number(po.AttachmentEntry) || null;
  if (!attachmentEntry) return { attachmentEntry: null, lines: [] };
  const att = await sapGet<{ Attachments2_Lines?: AttachmentLine[] }>(s, attachmentsPath(attachmentEntry));
  return { attachmentEntry, lines: att.Attachments2_Lines ?? [] };
}

export async function listPurchaseOrderAttachments(
  supplierId: number,
  docEntry: number
): Promise<{ attachmentEntry: number | null; files: MatchAttachment[] }> {
  const { endpoint } = await supplierEndpoint(supplierId);
  const { attachmentEntry, lines } = await withSapSession(endpoint, (s) => purchaseOrderAttachments(s, docEntry));
  return {
    attachmentEntry,
    files: lines.map((l) => ({
      line: Number(l.LineNum),
      name: attachmentFileName(l),
      date: l.AttachmentDate ? String(l.AttachmentDate).slice(0, 10) : null,
    })),
  };
}

export async function getPurchaseOrderAttachmentFile(
  supplierId: number,
  docEntry: number,
  line: number
): Promise<{ name: string; data: Buffer; contentType: string } | null> {
  const { endpoint } = await supplierEndpoint(supplierId);
  return withSapSession(endpoint, async (s) => {
    const { attachmentEntry, lines } = await purchaseOrderAttachments(s, docEntry);
    const l = lines.find((x) => Number(x.LineNum) === line);
    if (!attachmentEntry || !l) return null;
    const name = attachmentFileName(l);

    const base = String(l.FileName ?? '');
    const candidates = [attachmentFilePath(attachmentEntry, name)];
    if (base && base !== name) candidates.push(attachmentFilePath(attachmentEntry, base));
    if (lines.length === 1) candidates.push(`Attachments2(${attachmentEntry})/$value`);

    let lastError: unknown = null;
    for (const path of candidates) {
      try {
        const file = await sapGetBinary(s, path);
        return { name, ...file };
      } catch (err) {
        lastError = err;
        console.warn(
          `[cruce OV/OC] Anexo no disponible con ${path} (TargetPath ${String(l.TargetPath ?? '')}):`,
          err instanceof SapError ? `${err.status} ${err.friendly}` : err
        );
        // Solo se reintenta cuando SAP dice que no encuentra el archivo (4xx); lo demás se propaga.
        if (!(err instanceof SapError) || err.status >= 500 || err.status === 401) throw err;
      }
    }
    throw lastError;
  });
}

export interface MatchDetailParams {
  supplierId: number;
  clientId: number | null;
  purchaseOrder: number | null;
  salesOrders: number[];
}

export async function getMatchOrderDetail(p: MatchDetailParams): Promise<MatchOrderDetail> {
  const companies = await getMatchCompanies(p.clientId ? [p.supplierId, p.clientId] : [p.supplierId]);
  const supplier = companies.get(p.supplierId);
  if (!supplier) throw new MatchConfigError('La empresa cliente no existe.', 400);
  if (!supplier.external && !supplier.endpoint) {
    throw new MatchConfigError(`${supplier.name} no tiene un endpoint SAP configurado.`);
  }
  const client = p.clientId ? companies.get(p.clientId) ?? null : null;

  const warnings: string[] = [];

  const purchaseTask: Promise<SapDocument | null> =
    supplier.external || !supplier.endpoint || p.purchaseOrder === null
      ? Promise.resolve(null)
      : withSapSession(supplier.endpoint, async (s) => {
          const data = await sapGet<{ value?: SapDocument[] }>(
            s,
            purchaseOrderDetailPath(p.purchaseOrder!, client?.keyword)
          );
          return data.value?.[0] ?? null;
        }).catch((err) => {
          warnings.push(`No se pudo consultar la OC ${p.purchaseOrder} en ${supplier.name}: ${errorText(err)}`);
          return null;
        });

  const fetchSales = async (): Promise<SapDocument[]> => {
    if (p.salesOrders.length === 0) return [];
    if (!client?.endpoint) {
      warnings.push('La empresa cliente no tiene un endpoint SAP configurado: no se puede consultar la OV.');
      return [];
    }
    try {
      return await withSapSession(client.endpoint, (s) =>
        sapGetAll<SapDocument>(s, salesOrdersDetailPath(p.salesOrders, supplier.keyword), { cap: 50 })
      );
    } catch (err) {
      warnings.push(`No se pudo consultar la OV en ${client.name}: ${errorText(err)}`);
      return [];
    }
  };
  const salesTask = fetchSales();

  const [purchaseOrder, salesOrders] = await Promise.all([purchaseTask, salesTask]);
  return { purchaseOrder, salesOrders, warnings };
}
