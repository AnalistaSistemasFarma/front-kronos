/**
 * NEXO GSS — reglas PURAS de vistas y usuarios de reportes (2026-11-30), sin base, red ni
 * `node:crypto` (las usa también la pantalla). Contrato «vistas de reportes administradas desde
 * SynerLink (v1)»: SynerLink es la fuente de verdad y Nexo GSS (antes «API SAP») descarga la
 * configuración firmada (GET /api/integrations/nexo-gss/config). Nexo GSS vuelve a validar todo y
 * rechaza el documento entero si algo no cumple, así que aquí se valida igual de estricto.
 */
import { SAP_API_COMPANIES } from '../api-permissions/subject-rules';

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/** Solo vistas que SAP marca para el Service Layer (terminan en B1SLQuery). */
export const REPORT_VIEW_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,90}B1SLQuery$/;
/** Campo de una vista: letras (con tildes), números y guion bajo. */
export const REPORT_FIELD_PATTERN = /^[\p{L}_][\p{L}\p{N}_]{0,127}$/u;
export const REPORT_USER_NAME_PATTERN = /^[A-Za-z0-9_.-]{3,50}$/;
/** bcrypt $2a$ / $2b$ con su costo (2 dígitos) y 53 caracteres de sal + hash. */
export const REPORT_HASH_PATTERN = /^\$2[ab]\$(\d{2})\$[./A-Za-z0-9]{53}$/;
export const REPORT_HASH_MIN_COST = 10;
/** Costo con el que SynerLink genera los hash. */
export const REPORT_HASH_COST = 12;

export const REPORT_LIMITS = {
  maxFields: 200,
  maxOrderFields: 5,
  maxViews: 200,
  maxUsers: 200,
  /** Tamaño máximo del documento firmado (bytes). */
  maxDocumentBytes: 1024 * 1024,
} as const;

/** Contraseña de los usuarios de reportes: 24 caracteres de este alfabeto (64 símbolos). */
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

/** Hash bcrypt aceptado por Nexo GSS ($2a$/$2b$, costo >= 10). */
export function isReportPasswordHash(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = REPORT_HASH_PATTERN.exec(value);
  return Boolean(match) && Number(match![1]) >= REPORT_HASH_MIN_COST;
}

/* ─────────────────────────────── Campos y orden ─────────────────────────────── */

/** 1 a 200 campos, sin repetir, cada uno con el patrón del contrato. */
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

/** «Tipo,NDocumento,Linea» o «Fecha desc» → partes. null si no cumple el formato. */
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

/** Partes → texto canónico del contrato (coma sin espacios, « desc» opcional). */
export function formatReportOrder(items: readonly ReportOrderItem[]): string {
  return items.map((i) => (i.desc ? `${i.field} desc` : i.field)).join(',');
}

/**
 * Orden: 1 a 5 campos DE LA LISTA, sin repetir, cada uno con « desc» opcional. Acepta el texto
 * (se normaliza: espacios alrededor de las comas y DESC en mayúsculas) o la lista de partes.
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

/* ─────────────────────────────── Cuerpos de la administración ─────────────────────────────── */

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

/** Crear o editar una vista (cuerpo completo). */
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

/** Ids de la base (enteros positivos, sin repetir, máximo 200). */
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

/** Contraseña con los bytes aleatorios dados (uno por carácter; 64 símbolos = sin sesgo). */
export function passwordFromRandomBytes(bytes: Uint8Array): string {
  if (bytes.length < REPORT_PASSWORD_LENGTH) throw new Error('Faltan bytes aleatorios');
  let out = '';
  for (let i = 0; i < REPORT_PASSWORD_LENGTH; i++) out += REPORT_PASSWORD_ALPHABET[bytes[i] & 63];
  return out;
}

/* ─────────────────────────────── Documento de configuración ─────────────────────────────── */

export interface ReportViewRow {
  name: string;
  company: string;
  orderBy: string;
  /** JSON con la lista de campos (columna fields). */
  fieldsJson: string;
  active: boolean;
}

export interface ReportUserRow {
  name: string;
  company: string;
  passwordHash: string;
  active: boolean;
  /** Nombres de las vistas vinculadas (activas o no; aquí se filtran). */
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
 * Vistas y usuarios del documento: solo filas ACTIVAS y válidas. Un usuario recibe solo vistas
 * activas de SU empresa; sin vistas no se envía. Una fila que no cumple las reglas (p. ej.
 * editada a mano en la base) se omite y se anota en `skipped` (falla cerrado: nadie gana acceso).
 * Más de 200 vistas o usuarios = error (no se manda un documento que Nexo GSS rechazaría).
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

/* ─────────────────────────────── Columnas de una vista (Nexo GSS) ─────────────────────────────── */

export interface ReportViewColumn {
  name: string;
  /** Tipo de SAP; "" cuando Nexo GSS lee por Service Layer. */
  type: string;
  /** false = el nombre no cumple el patrón del contrato: no se puede publicar. */
  allowed: boolean;
}

const MAX_COLUMNS = 1000;

/** `{"value":[{"name":"Llave","type":"nvarchar"},…]}` → columnas en el orden de la vista. null si la forma no cuadra. */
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
