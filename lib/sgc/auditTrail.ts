import { SGC_AUDIT_VALUE_CELL_SEPARATOR } from './auditValues';
import { SgcError } from './errors';
import type { SgcCompanyAccess } from './permissions';
import { SGC_SIGNATURE_CONSENT_REQUIRED_MESSAGE } from './signature/consent';
import { canonicalJson, sha256HexOf } from './signature/record';
import { brandText } from '../brand/config';

/**
 * COMPANY AUDIT TRAIL (COD-11, URS-AUD-03/05) — pure rules (tested with Vitest).
 *
 * Quality (or a platform admin with access to the company) queries the whole
 * company's sgc.audit_log with filters, exports it, and signs the periodic
 * review of a period (sgc.audit_review, insert-only) with the SGC electronic
 * signature (re-authentication with the SynerLink password + consent).
 */

export const SGC_AUDIT_TRAIL_PAGE_SIZES = [25, 50, 100, 200] as const;
export const SGC_AUDIT_TRAIL_EXPORT_MAX = 20_000;
export const SGC_AUDIT_REVIEW_SCHEMA = 'sgc-revision-auditoria/v1';
const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000;

/** Platform admin roles (same rule as the global admin of SynerLink). */
export function isPlatformAdminRole(role: string | null | undefined): boolean {
  return role === 'admin' || role === 'super_user';
}

/**
 * Who may see a company's audit trail: SGC Quality of that company, or a
 * platform admin who has SGC access to that company. Never a company outside
 * the person's access.
 */
export function canViewCompanyAudit(access: readonly SgcCompanyAccess[], idCompany: number, platformAdmin: boolean): boolean {
  const entry = access.find((a) => a.idCompany === idCompany);
  if (!entry) return false;
  return entry.canQuality || (platformAdmin && entry.canRead);
}

export interface SgcAuditTrailFilters {
  /** Inclusive Colombia-day range as UTC instants: [from, toExclusive). */
  from: Date | null;
  toExclusive: Date | null;
  user: string | null;
  documentCode: string | null;
  action: string | null;
}

export interface SgcAuditTrailQuery {
  filters: SgcAuditTrailFilters;
  page: number;
  pageSize: number;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** YYYY-MM-DD (Colombia day) to the UTC instant where that day starts; null if invalid. */
export function bogotaDayStart(value: string | null | undefined): Date | null {
  const m = DAY.exec((value ?? '').trim());
  if (!m) return null;
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const check = new Date(utc);
  if (check.getUTCFullYear() !== Number(m[1]) || check.getUTCMonth() !== Number(m[2]) - 1 || check.getUTCDate() !== Number(m[3])) return null;
  return new Date(utc + BOGOTA_OFFSET_MS);
}

function text(params: URLSearchParams, name: string, max: number): string | null {
  const v = params.get(name)?.trim();
  return v ? v.slice(0, max) : null;
}

/** Reads ?from=&to=&user=&document=&action=&page=&pageSize= (dates as YYYY-MM-DD, Colombia days). */
export function parseAuditTrailQuery(params: URLSearchParams): SgcAuditTrailQuery {
  const from = bogotaDayStart(params.get('from'));
  const toStart = bogotaDayStart(params.get('to'));
  if (from && toStart && toStart < from) throw new SgcError('La fecha final no puede ser anterior a la inicial.');
  const page = Number(params.get('page'));
  const size = Number(params.get('pageSize'));
  return {
    filters: {
      from,
      toExclusive: toStart ? new Date(toStart.getTime() + 24 * 60 * 60 * 1000) : null,
      user: text(params, 'user', 255)?.toLowerCase() ?? null,
      documentCode: text(params, 'document', 60),
      action: text(params, 'action', 80),
    },
    page: Number.isInteger(page) && page > 0 ? page : 1,
    pageSize: (SGC_AUDIT_TRAIL_PAGE_SIZES as readonly number[]).includes(size) ? size : 50,
  };
}

export interface SgcAuditTrailRow {
  id: string;
  at: string;
  actor: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  ip: string | null;
  detail: string | null;
  /** Compact old value: one line per changed field ("field: value"); empty when not applicable. */
  before: string[];
  /** Compact new value: one line per changed field ("field: value"); empty when not applicable. */
  after: string[];
  /** Full stored old value (masked JSON); null when absent. */
  beforeJson: string | null;
  /** Full stored new value (masked JSON); null when absent. */
  afterJson: string | null;
}

export const SGC_AUDIT_TRAIL_HEADERS = ['fecha_utc', 'quien', 'accion', 'entidad', 'id', 'ip', 'detalle', 'valor_anterior', 'valor_nuevo', 'valor_anterior_json', 'valor_nuevo_json'] as const;

/** Excel column widths, in the order of SGC_AUDIT_TRAIL_HEADERS. */
export const SGC_AUDIT_TRAIL_XLSX_WIDTHS = [24, 32, 30, 18, 12, 16, 80, 60, 60, 60, 60] as const;

/** Excel/CSV cell guard: a value starting with = + - @ (or tab) is prefixed with ' (formula injection). */
export function safeCell(value: unknown): string {
  const s = String(value ?? '').replace(/\r?\n/g, ' ');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export function auditTrailRowCells(r: SgcAuditTrailRow): string[] {
  const joined = (lines: readonly string[]) => lines.join(SGC_AUDIT_VALUE_CELL_SEPARATOR);
  return [r.at, r.actor, r.action, r.entity, r.entityId, r.ip, r.detail, joined(r.before), joined(r.after), r.beforeJson, r.afterJson].map(safeCell);
}

/** CSV (separator ;, as Excel in Spanish opens it) with BOM. */
export function auditTrailToCsv(rows: readonly SgcAuditTrailRow[]): string {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = [SGC_AUDIT_TRAIL_HEADERS.map(q).join(';')];
  for (const r of rows) lines.push(auditTrailRowCells(r).map(q).join(';'));
  return `﻿${lines.join('\r\n')}\r\n`;
}

/** SHA-256 of the events reviewed (canonical JSON of id, time, actor and action), stored with the review. */
export function auditEventsSha256(rows: readonly Pick<SgcAuditTrailRow, 'id' | 'at' | 'actor' | 'action'>[]): string {
  return sha256HexOf(canonicalJson(rows.map((r) => [r.id, r.at, r.actor, r.action])));
}

export interface SgcAuditReviewInput {
  periodFrom: string;
  periodTo: string;
  observations: string;
  conclusion: string;
  password: string;
}

/** Validates the review form. Without password, consent, observations or conclusion nothing is signed. */
export function validateAuditReviewInput(raw: Record<string, unknown>, today: string): SgcAuditReviewInput {
  const periodFrom = typeof raw.periodFrom === 'string' ? raw.periodFrom.trim() : '';
  const periodTo = typeof raw.periodTo === 'string' ? raw.periodTo.trim() : '';
  const from = bogotaDayStart(periodFrom);
  const to = bogotaDayStart(periodTo);
  if (!from || !to) throw new SgcError('Indique el periodo revisado (fecha inicial y final).');
  if (to < from) throw new SgcError('La fecha final del periodo no puede ser anterior a la inicial.');
  if (periodTo > today) throw new SgcError('El periodo revisado no puede terminar en una fecha futura.');
  const observations = typeof raw.observations === 'string' ? raw.observations.trim() : '';
  const conclusion = typeof raw.conclusion === 'string' ? raw.conclusion.trim() : '';
  if (observations.length < 5) throw new SgcError('Escriba las observaciones de la revisión (mínimo 5 caracteres).');
  if (observations.length > 4000) throw new SgcError('Las observaciones admiten máximo 4000 caracteres.');
  if (conclusion.length < 5) throw new SgcError('Escriba la conclusión de la revisión (mínimo 5 caracteres).');
  if (conclusion.length > 2000) throw new SgcError('La conclusión admite máximo 2000 caracteres.');
  if (raw.consentAccepted !== true) throw new SgcError(SGC_SIGNATURE_CONSENT_REQUIRED_MESSAGE);
  const password = typeof raw.password === 'string' ? raw.password : '';
  if (!password) throw new SgcError(brandText('Escriba su contraseña de SynerLink para firmar (reautenticación).'), 401);
  if (password.length > 200) throw new SgcError('Contraseña inválida.', 401);
  return { periodFrom, periodTo, observations, conclusion, password };
}

export interface SgcAuditReviewRecord {
  idCompany: number;
  periodFrom: string;
  periodTo: string;
  reviewerEmail: string;
  reviewerName: string | null;
  observations: string;
  conclusion: string;
  eventsCount: number;
  eventsSha256: string;
  consentVersion: string;
  reviewedAt: string;
}

/** Hash that seals the signed review (the password is never part of it). */
export function auditReviewSignatureHash(r: SgcAuditReviewRecord): string {
  return sha256HexOf(canonicalJson({ schema: SGC_AUDIT_REVIEW_SCHEMA, ...r }));
}
