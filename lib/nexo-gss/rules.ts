/**
 * NEXO GSS — PURE rules for report views and report users (2026-11-30), with no database, network
 * or `node:crypto` (the screen uses them too). Contract «report views managed from SynerLink (v1)»:
 * SynerLink is the source of truth and Nexo GSS (formerly «API SAP») downloads the signed
 * configuration (GET /api/integrations/nexo-gss/config). Nexo GSS validates everything again and
 * rejects the whole document if anything fails, so validation here is just as strict.
 */
import { SAP_API_COMPANIES } from '../api-permissions/subject-rules';

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/** Only views that SAP exposes to the Service Layer (they end in B1SLQuery). */
export const REPORT_VIEW_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,90}B1SLQuery$/;
/** View field: letters (accents allowed), digits and underscore. */
export const REPORT_FIELD_PATTERN = /^[\p{L}_][\p{L}\p{N}_]{0,127}$/u;
export const REPORT_USER_NAME_PATTERN = /^[A-Za-z0-9_.-]{3,50}$/;
/** bcrypt $2a$ / $2b$ with its cost (2 digits) and 53 characters of salt + hash. */
export const REPORT_HASH_PATTERN = /^\$2[ab]\$(\d{2})\$[./A-Za-z0-9]{53}$/;
export const REPORT_HASH_MIN_COST = 10;
/** Cost that SynerLink uses to create the hashes. */
export const REPORT_HASH_COST = 12;

export const REPORT_LIMITS = {
  maxFields: 200,
  maxOrderFields: 5,
  maxViews: 200,
  maxUsers: 200,
  /** Maximum size of the signed document (bytes). */
  maxDocumentBytes: 1024 * 1024,
} as const;

/** Report user password: 24 characters from this alphabet (64 symbols). */
export const REPORT_PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_.!@%*';
export const REPORT_PASSWORD_LENGTH = 24;

export const REPORT_COMPANY_KEYS: readonly string[] = SAP_API_COMPANIES.map((c) => c.clave);

export function isReportCompany(value: unknown): value is string {
  return typeof value === 'string' && REPORT_COMPANY_KEYS.includes(value);
}

export function isReportViewName(value: unknown): value is string {
  return typeof value === 'string' && REPORT_VIEW_NAME_PATTERN.test(value);
}

export function isReportUserName(value: unknown): value is string {
  return typeof value === 'string' && REPORT_USER_NAME_PATTERN.test(value);
}

/** bcrypt hash that Nexo GSS accepts ($2a$/$2b$, cost >= 10). */
export function isReportPasswordHash(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = REPORT_HASH_PATTERN.exec(value);
  return Boolean(match) && Number(match![1]) >= REPORT_HASH_MIN_COST;
}

/* ─────────────────────────────── Fields and order ─────────────────────────────── */

/** 1 to 200 fields, no duplicates, each one matching the contract pattern. */
export function parseReportFields(value: unknown): Result<string[]> {
  if (!Array.isArray(value) || value.length === 0) return { ok: false, error: 'Elige al menos un campo' };
  if (value.length > REPORT_LIMITS.maxFields) {
    return { ok: false, error: `Máximo ${REPORT_LIMITS.maxFields} campos por vista` };
  }
  const fields: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !REPORT_FIELD_PATTERN.test(item)) {
      return { ok: false, error: 'Hay un campo con un nombre no válido' };
    }
    if (fields.includes(item)) return { ok: false, error: `El campo ${item} está repetido` };
    fields.push(item);
  }
  return { ok: true, value: fields };
}

export interface ReportOrderItem {
  field: string;
  desc: boolean;
}

/** «Tipo,NDocumento,Linea» or «Fecha desc» → parts. null when the format does not match. */
export function splitReportOrder(order: string): ReportOrderItem[] | null {
  const parts = order.split(',');
  if (parts.length === 0 || parts.length > REPORT_LIMITS.maxOrderFields) return null;
  const items: ReportOrderItem[] = [];
  for (const part of parts) {
    const desc = part.endsWith(' desc');
    const field = desc ? part.slice(0, -' desc'.length) : part;
    if (!REPORT_FIELD_PATTERN.test(field)) return null;
    items.push({ field, desc });
  }
  return items;
}

/** Parts → canonical contract text (comma without spaces, optional « desc»). */
export function formatReportOrder(items: readonly ReportOrderItem[]): string {
  return items.map((i) => (i.desc ? `${i.field} desc` : i.field)).join(',');
}

/**
 * Order: 1 to 5 fields FROM THE LIST, no duplicates, each one with an optional « desc». Accepts the
 * text (normalized: spaces around commas and uppercase DESC) or the list of parts.
 */
export function parseReportOrder(value: unknown, fields: readonly string[]): Result<string> {
  let items: ReportOrderItem[] | null = null;
  if (typeof value === 'string') {
    const normalized = value
      .split(',')
      .map((p) => p.trim().replace(/\s+desc$/i, ' desc'))
      .join(',');
    items = splitReportOrder(normalized);
  } else if (Array.isArray(value)) {
    items = [];
    for (const raw of value) {
      const item = raw as Partial<ReportOrderItem> | null;
      if (!item || typeof item.field !== 'string' || typeof item.desc !== 'boolean') {
        items = null;
        break;
      }
      items.push({ field: item.field, desc: item.desc });
    }
  }
  if (!items || items.length === 0) return { ok: false, error: 'Elige de 1 a 5 campos para ordenar' };
  if (items.length > REPORT_LIMITS.maxOrderFields) return { ok: false, error: 'Máximo 5 campos para ordenar' };
  const seen = new Set<string>();
  for (const item of items) {
    if (!fields.includes(item.field)) return { ok: false, error: `El orden usa ${item.field}, que no está entre los campos elegidos` };
    if (seen.has(item.field)) return { ok: false, error: `El campo ${item.field} está repetido en el orden` };
    seen.add(item.field);
  }
  return { ok: true, value: formatReportOrder(items) };
}

/* ─────────────────────────────── Admin request bodies ─────────────────────────────── */

export interface ReportViewInput {
  name: string;
  company: string;
  fields: string[];
  order: string;
  active: boolean;
}

function asRecord(body: unknown): Record<string, unknown> | null {
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

/** Create or edit a view (full body). */
export function parseReportViewBody(body: unknown): Result<ReportViewInput> {
  const raw = asRecord(body);
  if (!raw) return { ok: false, error: 'Datos no válidos' };
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!isReportViewName(name)) {
    return { ok: false, error: 'Nombre de vista no válido: letras, números y _, y debe terminar en B1SLQuery' };
  }
  if (!isReportCompany(raw.company)) return { ok: false, error: 'Elige la empresa' };
  const fields = parseReportFields(raw.fields);
  if (!fields.ok) return fields;
  const order = parseReportOrder(raw.order, fields.value);
  if (!order.ok) return order;
  const active = raw.active === undefined ? true : raw.active;
  if (typeof active !== 'boolean') return { ok: false, error: 'Estado no válido' };
  return { ok: true, value: { name, company: raw.company, fields: fields.value, order: order.value, active } };
}

/** Database ids (positive integers, no duplicates, 200 at most). */
export function parseIdList(value: unknown, max: number = REPORT_LIMITS.maxViews): number[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const ids: number[] = [];
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item <= 0 || item > 999_999_999) return null;
    if (!ids.includes(item)) ids.push(item);
  }
  return ids;
}

export interface ReportUserCreateInput {
  name: string;
  company: string;
  viewIds: number[];
}

export function parseReportUserCreateBody(body: unknown): Result<ReportUserCreateInput> {
  const raw = asRecord(body);
  if (!raw) return { ok: false, error: 'Datos no válidos' };
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!isReportUserName(name)) {
    return { ok: false, error: 'Usuario no válido: de 3 a 50 caracteres (letras, números, punto, guion o _)' };
  }
  if (!isReportCompany(raw.company)) return { ok: false, error: 'Elige la empresa' };
  const viewIds = parseIdList(raw.viewIds ?? []);
  if (!viewIds) return { ok: false, error: 'Vistas no válidas' };
  return { ok: true, value: { name, company: raw.company, viewIds } };
}

export interface ReportUserPatch {
  active?: boolean;
  viewIds?: number[];
}

export function parseReportUserPatch(body: unknown): Result<ReportUserPatch> {
  const raw = asRecord(body);
  if (!raw) return { ok: false, error: 'Datos no válidos' };
  const patch: ReportUserPatch = {};
  if (raw.active !== undefined) {
    if (typeof raw.active !== 'boolean') return { ok: false, error: 'Estado no válido' };
    patch.active = raw.active;
  }
  if (raw.viewIds !== undefined) {
    const ids = parseIdList(raw.viewIds);
    if (!ids) return { ok: false, error: 'Vistas no válidas' };
    patch.viewIds = ids;
  }
  if (patch.active === undefined && patch.viewIds === undefined) return { ok: false, error: 'No hay cambios' };
  return { ok: true, value: patch };
}

/** Password from the given random bytes (one per character; 64 symbols = no bias). */
export function passwordFromRandomBytes(bytes: Uint8Array): string {
  if (bytes.length < REPORT_PASSWORD_LENGTH) throw new Error('Faltan bytes aleatorios');
  let out = '';
  for (let i = 0; i < REPORT_PASSWORD_LENGTH; i++) out += REPORT_PASSWORD_ALPHABET[bytes[i] & 63];
  return out;
}

/* ─────────────────────────────── Configuration document ─────────────────────────────── */

export interface ReportViewRow {
  name: string;
  company: string;
  orderBy: string;
  /** JSON with the list of fields (fields column). */
  fieldsJson: string;
  active: boolean;
}

export interface ReportUserRow {
  name: string;
  company: string;
  passwordHash: string;
  active: boolean;
  /** Names of the linked views (active or not; they are filtered here). */
  viewNames: string[];
}

export interface ReportConfigView {
  name: string;
  company: string;
  order: string;
  fields: string[];
}

export interface ReportConfigUser {
  name: string;
  company: string;
  views: string[];
  hash: string;
}

export type ReportConfigBody =
  | { ok: true; views: ReportConfigView[]; users: ReportConfigUser[]; skipped: string[] }
  | { ok: false; error: string };

function parseFieldsJson(json: string): string[] | null {
  try {
    const parsed = parseReportFields(JSON.parse(json));
    return parsed.ok ? parsed.value : null;
  } catch {
    return null;
  }
}

/**
 * Views and users of the document: only ACTIVE, valid rows. A user only gets active views of
 * THEIR company; a user with no views is not sent. A row that breaks the rules (for example,
 * edited by hand in the database) is left out and listed in `skipped` (fails closed: nobody gains access).
 * More than 200 views or users = error (a document that Nexo GSS would reject is not sent).
 */
export function buildReportConfigBody(viewRows: readonly ReportViewRow[], userRows: readonly ReportUserRow[]): ReportConfigBody {
  const skipped: string[] = [];
  const views: ReportConfigView[] = [];
  const viewCompany = new Map<string, string>();
  for (const row of viewRows) {
    if (!row.active) continue;
    const fields = parseFieldsJson(row.fieldsJson);
    const order = fields ? parseReportOrder(row.orderBy, fields) : null;
    if (
      !isReportViewName(row.name) ||
      !isReportCompany(row.company) ||
      !fields ||
      !order?.ok ||
      order.value !== row.orderBy ||
      viewCompany.has(row.name)
    ) {
      skipped.push(`vista ${row.name}`);
      continue;
    }
    viewCompany.set(row.name, row.company);
    views.push({ name: row.name, company: row.company, order: row.orderBy, fields });
  }

  const users: ReportConfigUser[] = [];
  const userKeys = new Set<string>();
  for (const row of userRows) {
    if (!row.active) continue;
    const key = row.name.toLowerCase();
    if (!isReportUserName(row.name) || !isReportCompany(row.company) || !isReportPasswordHash(row.passwordHash) || userKeys.has(key)) {
      skipped.push(`usuario ${row.name}`);
      continue;
    }
    const userViews = [...new Set(row.viewNames)].filter((name) => viewCompany.get(name) === row.company).sort();
    if (userViews.length === 0) continue;
    userKeys.add(key);
    users.push({ name: row.name, company: row.company, views: userViews, hash: row.passwordHash });
  }

  if (views.length > REPORT_LIMITS.maxViews) return { ok: false, error: `Más de ${REPORT_LIMITS.maxViews} vistas activas` };
  if (users.length > REPORT_LIMITS.maxUsers) return { ok: false, error: `Más de ${REPORT_LIMITS.maxUsers} usuarios activos` };
  views.sort((a, b) => a.name.localeCompare(b.name));
  users.sort((a, b) => a.name.localeCompare(b.name));
  return { ok: true, views, users, skipped };
}

/* ─────────────────────────────── View columns (Nexo GSS) ─────────────────────────────── */

export interface ReportViewColumn {
  name: string;
  /** SAP type; "" when Nexo GSS reads through the Service Layer. */
  type: string;
  /** false = the name does not match the contract pattern: it cannot be published. */
  allowed: boolean;
}

const MAX_COLUMNS = 1000;

/** `{"value":[{"name":"Llave","type":"nvarchar"},…]}` → columns in view order. null when the shape does not match. */
export function parseViewColumnsResponse(body: unknown): ReportViewColumn[] | null {
  const raw = asRecord(body);
  if (!raw || !Array.isArray(raw.value) || raw.value.length > MAX_COLUMNS) return null;
  const columns: ReportViewColumn[] = [];
  const seen = new Set<string>();
  for (const item of raw.value) {
    const col = asRecord(item);
    if (!col || typeof col.name !== 'string' || col.name.length === 0 || col.name.length > 256) return null;
    const type = typeof col.type === 'string' ? col.type.slice(0, 60) : '';
    if (seen.has(col.name)) continue;
    seen.add(col.name);
    columns.push({ name: col.name, type, allowed: REPORT_FIELD_PATTERN.test(col.name) });
  }
  return columns;
}

/* ───────────── Configured on the Nexo GSS server (GET /admin/catalogo) ───────────── */

/** A view from Nexo GSS's code catalog: SynerLink shows it but cannot change it. */
export interface ServerReportView {
  name: string;
  companies: string[];
  fields: string[];
  order: string;
  /** Labels of the Nexo GSS servers that have it (filled by mergeServerCatalogs). */
  servers: string[];
}

/** A report user from Nexo GSS's .env (REPORTES_USUARIOS): shown read-only, never with its hash. */
export interface ServerReportUser {
  name: string;
  company: string;
  views: string[];
  /** Labels of the Nexo GSS servers that have it (filled by mergeServerCatalogs). */
  servers: string[];
}

export interface ServerCatalog {
  views: ServerReportView[];
  users: ServerReportUser[];
}

const MAX_SERVER_ITEMS = 500;

function stringList(value: unknown, max: number): string[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.length === 0 || item.length > 256) return null;
    out.push(item);
  }
  return out;
}

/** `{"views":[…],"users":[…]}` from Nexo GSS → catalog. null when the shape does not match. */
export function parseServerCatalogResponse(body: unknown): ServerCatalog | null {
  const raw = asRecord(body);
  if (!raw || !Array.isArray(raw.views) || !Array.isArray(raw.users)) return null;
  if (raw.views.length > MAX_SERVER_ITEMS || raw.users.length > MAX_SERVER_ITEMS) return null;
  const views: ServerReportView[] = [];
  for (const item of raw.views) {
    const v = asRecord(item);
    if (!v || !isReportViewName(v.name)) return null;
    const companies = stringList(v.companies, 50);
    const fields = stringList(v.fields, MAX_COLUMNS);
    if (!companies || !fields || typeof v.order !== 'string') return null;
    views.push({ name: v.name, companies, fields, order: v.order.slice(0, 500), servers: [] });
  }
  const users: ServerReportUser[] = [];
  for (const item of raw.users) {
    const u = asRecord(item);
    if (!u || typeof u.name !== 'string' || u.name.length === 0 || u.name.length > 50 || typeof u.company !== 'string') return null;
    const userViews = stringList(u.views, MAX_SERVER_ITEMS);
    if (!userViews) return null;
    users.push({ name: u.name, company: u.company.slice(0, 50), views: userViews, servers: [] });
  }
  return { views, users };
}

/**
 * Joins the catalogs of several Nexo GSS servers: the same view (by name) or the same user (by
 * name, case-insensitive) appears once, with every server that has it. If a user differs between
 * servers (company or views), each version is kept apart so nothing is hidden.
 */
export function mergeServerCatalogs(list: { server: string; catalog: ServerCatalog }[]): ServerCatalog {
  const views = new Map<string, ServerReportView>();
  const users = new Map<string, ServerReportUser>();
  for (const { server, catalog } of list) {
    for (const v of catalog.views) {
      const found = views.get(v.name);
      if (found) {
        if (!found.servers.includes(server)) found.servers.push(server);
      } else views.set(v.name, { ...v, servers: [server] });
    }
    for (const u of catalog.users) {
      const key = `${u.name.toLowerCase()}|${u.company}|${[...u.views].sort().join('+')}`;
      const found = users.get(key);
      if (found) {
        if (!found.servers.includes(server)) found.servers.push(server);
      } else users.set(key, { ...u, servers: [server] });
    }
  }
  return {
    views: [...views.values()].sort((a, b) => a.name.localeCompare(b.name)),
    users: [...users.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}
