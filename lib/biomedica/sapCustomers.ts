import { SgcError } from '../sgc/errors';
import { PAGE_SIZE, searchPath, searchRows } from '../sales/search';
import { sapGet, sapLogin, sapLogout } from '../sap/serviceLayer';
import type { BiomedDb } from './inventario';

/**
 * SAP CUSTOMERS AND DELIVERY POINTS for the equipment distribution (2026-11-30, Calidad OLP: the location of a
 * distributed equipment can only be one of the customer's delivery points already mapped in SAP). Read only.
 */

export interface CustomerOption {
  cardCode: string;
  cardName: string;
  city: string;
}

export interface DeliveryPoint {
  code: string;
  street: string;
  city: string;
  county: string;
  isDefault: boolean;
}

/** Reads SAP of a company and returns the result of `fn` (one Service Layer session, always closed). */
export async function withCompanySap<T>(db: BiomedDb, idCompany: number, fn: (get: <R>(path: string) => Promise<R>) => Promise<T>): Promise<T> {
  const ep = await db.sap_endpoints.findFirst({ where: { id_company: idCompany }, orderBy: [{ is_active: 'desc' }, { id_sap_endpoint: 'asc' }] });
  if (!ep?.base_url || !ep.client) throw new SgcError('La empresa no tiene SAP configurado.', 409);
  const session = await sapLogin({ baseUrl: ep.base_url, username: ep.username ?? '', password: ep.password ?? '', companyDB: ep.client });
  try {
    return await fn(<R>(path: string) => sapGet<R>(session, path, { Prefer: `odata.maxpagesize=${PAGE_SIZE}` }));
  } finally {
    await sapLogout(session);
  }
}

export type SapReader = <R>(path: string) => Promise<R>;

/** Active customers whose code or name contains the text (first page). */
export async function searchCustomers(get: SapReader, q: string): Promise<CustomerOption[]> {
  const text = q.trim().slice(0, 60);
  if (text.length < 2) return [];
  const data = await get<Record<string, unknown>>(searchPath('customer', { q: text, page: 0 }));
  return searchRows('customer', data).map((r) => ({ cardCode: String(r.CardCode), cardName: String(r.CardName), city: String(r.City ?? '') }));
}

/** Delivery points (ship-to addresses) of a customer, with its name. */
export async function customerDeliveryPoints(get: SapReader, cardCode: string): Promise<{ cardCode: string; cardName: string; points: DeliveryPoint[] }> {
  const code = cardCode.trim().slice(0, 50);
  if (!code) throw new SgcError('Elija el cliente.', 400);
  let data: Record<string, unknown>;
  try {
    data = await get<Record<string, unknown>>(searchPath('customer_detail', { cardCode: code }));
  } catch {
    throw new SgcError('El cliente no existe en SAP.', 404);
  }
  const points = searchRows('customer_detail', data).map((r) => ({
    code: String(r.AddressName),
    street: String(r.Street ?? ''),
    city: String(r.City ?? ''),
    county: String(r.County ?? ''),
    isDefault: Boolean(r.isDefault),
  }));
  return { cardCode: String(data.CardCode ?? code), cardName: String(data.CardName ?? ''), points };
}

/** The location written on the equipment when it is distributed to a SAP delivery point. */
export async function resolveDeliveryPoint(get: SapReader, cardCode: unknown, shipToCode: unknown) {
  const code = typeof cardCode === 'string' ? cardCode : '';
  const shipTo = typeof shipToCode === 'string' ? shipToCode.trim() : '';
  if (!code.trim() || !shipTo) throw new SgcError('Elija el cliente y el punto de entrega de SAP.', 400);
  const c = await customerDeliveryPoints(get, code);
  const point = c.points.find((p) => p.code === shipTo);
  if (!point) throw new SgcError(`El punto de entrega ${shipTo} no está en SAP para el cliente ${c.cardName || code}.`, 400);
  return {
    customerCode: c.cardCode,
    shipToCode: point.code,
    cliente: c.cardName.slice(0, 200) || c.cardCode,
    sede: point.code.slice(0, 200),
    zona: point.county ? point.county.slice(0, 100) : null,
    ciudad: (point.city || point.county || '—').slice(0, 100),
  };
}
