import { daysUntil } from './renewals';

/**
 * Dashboard TI - «Servicios» (NOC, 2026-12-01): monitored services of each
 * company. Pure helpers: kinds, validation and the green / yellow / red rules
 * confirmed by Cristian Baldion.
 */

export const NOC_KINDS = [
  { value: 'ping', label: 'Ping (equipo / servidor / IP)' },
  { value: 'http', label: 'Página web' },
  { value: 'cert', label: 'Certificado SSL' },
] as const;
export type NocKind = (typeof NOC_KINDS)[number]['value'];
export const nocKindLabel = (v: string) => NOC_KINDS.find((k) => k.value === v)?.label ?? v;
export const isNocKind = (v: unknown): v is NocKind => typeof v === 'string' && NOC_KINDS.some((k) => k.value === v);

export type NocStatus = 'green' | 'yellow' | 'red' | 'unknown';

/** Thresholds: answer under 200 ms is green; certificates expiring within 30 days are yellow. */
export const SLOW_PING_MS = 200;
export const SLOW_HTTP_MS = 1500;
export const CERT_WARNING_DAYS = 30;

export interface NocResult {
  status: Exclude<NocStatus, 'unknown'>;
  latencyMs: number | null;
  detail: string;
  /** Certificate that was read: its date (yyyy-mm-dd) and who served it. Not stored. */
  served?: { until: string; origin: string };
}

export function pingStatus(latencyMs: number | null): NocResult {
  if (latencyMs == null) return { status: 'red', latencyMs: null, detail: 'No responde' };
  return {
    status: latencyMs < SLOW_PING_MS ? 'green' : 'yellow',
    latencyMs,
    detail: latencyMs < SLOW_PING_MS ? 'Responde' : 'Responde lento',
  };
}

export function httpStatus(code: number | null, latencyMs: number | null, error?: string): NocResult {
  if (code == null) return { status: 'red', latencyMs, detail: error ? `Sin respuesta: ${error}` : 'Sin respuesta' };
  if (code >= 500) return { status: 'red', latencyMs, detail: `Error ${code}` };
  if (code >= 400) return { status: 'yellow', latencyMs, detail: `Responde con ${code}` };
  if (latencyMs != null && latencyMs >= SLOW_HTTP_MS) return { status: 'yellow', latencyMs, detail: `Responde lento (${code})` };
  return { status: 'green', latencyMs, detail: `Responde (${code})` };
}

export function certStatus(validTo: Date | null, now: Date, error?: string): NocResult {
  if (!validTo || Number.isNaN(validTo.getTime())) {
    return { status: 'red', latencyMs: null, detail: error ? `No se pudo leer el certificado: ${error}` : 'No se pudo leer el certificado' };
  }
  const days = Math.floor((validTo.getTime() - now.getTime()) / 86400000);
  const until = validTo.toISOString().slice(0, 10);
  if (days < 0) return { status: 'red', latencyMs: null, detail: `Vencido desde ${until}` };
  if (days <= CERT_WARNING_DAYS) return { status: 'yellow', latencyMs: null, detail: `Vence en ${days} días (${until})` };
  return { status: 'green', latencyMs: null, detail: `Vigente hasta ${until} (${days} días)` };
}

export interface ServedCert {
  validTo: Date | null;
  /** True when the certificate covers the monitored name. */
  matchesHost: boolean;
  commonName: string;
  issuer: string;
  /** Address that answered, as seen from the SynerLink server. */
  ip: string;
}

/**
 * Result of the certificate served to the SynerLink server (2026-12-22). It says who issued it
 * and which address answered, because inside the network a name can lead to another device than
 * from a browser. A certificate of another name is reported as such: its date is not the
 * date of the monitored site, so it is a warning and never red.
 */
export function servedCertStatus(cert: ServedCert, now: Date): NocResult {
  const origin = [cert.issuer ? `emitido por ${cert.issuer}` : '', cert.ip ? `responde ${cert.ip}` : ''].filter(Boolean).join(' · ');
  const served =
    cert.validTo && !Number.isNaN(cert.validTo.getTime()) ? { served: { until: cert.validTo.toISOString().slice(0, 10), origin } } : {};
  if (!cert.matchesHost && cert.validTo) {
    const other = `Responde con otro certificado (${cert.commonName || 'sin nombre'}); no se pudo leer el de este sitio`;
    return { status: 'yellow', latencyMs: null, detail: [other, origin].filter(Boolean).join(' · '), ...served };
  }
  const r = certStatus(cert.validTo, now, cert.validTo ? undefined : 'sin certificado');
  return { ...r, detail: [r.detail, origin].filter(Boolean).join(' · '), ...served };
}

/**
 * Certificate with a registered date (2026-12-23, Cristian Baldion): the date typed by hand
 * decides the color and the served one is only informative. A registered date that passed is a
 * warning (it may just need an update) and red only when the served certificate expired too.
 */
function registeredCertStatus(r: NocResult, served: { until: string; origin: string }, expiresOn: string, days: number): NocResult {
  const text =
    days < 0
      ? `Fecha registrada vencida (${expiresOn})`
      : days <= CERT_WARNING_DAYS
        ? `Vence en ${days} días (${expiresOn}), según lo registrado`
        : `Vigente hasta ${expiresOn} (${days} días), según lo registrado`;
  const other = served.until === expiresOn ? '' : `el servidor publica ${served.until}`;
  const status = days > CERT_WARNING_DAYS ? 'green' : days < 0 && r.status === 'red' ? 'red' : 'yellow';
  return { status, latencyMs: r.latencyMs, detail: [text, other, served.origin].filter(Boolean).join(' · ') };
}

/**
 * Adds the expiration date typed by hand (2026-12-22) to a check result. For a certificate that
 * was read, that date replaces the served one (registeredCertStatus). For the rest it can only
 * warn: a service that answers turns yellow within 30 days or once the date has passed
 * (never red, so it opens no case), and it never hides what the live check found.
 */
export function withRegisteredExpiry(r: NocResult, expiresOn: string, today: string): NocResult {
  const days = daysUntil(expiresOn, today);
  if (days == null) return r;
  if (r.served) return registeredCertStatus(r, r.served, expiresOn, days);
  if (r.status === 'green' && days <= CERT_WARNING_DAYS) {
    const text = days < 0 ? `fecha registrada vencida (${expiresOn})` : `vence en ${days} días según lo registrado (${expiresOn})`;
    return { ...r, status: 'yellow', detail: `${r.detail} · ${text}` };
  }
  return r.detail.includes(expiresOn) ? r : { ...r, detail: `${r.detail} · fecha registrada ${expiresOn}` };
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Worst status first: red > yellow > unknown > green. */
export function worstStatus(list: NocStatus[]): NocStatus {
  for (const s of ['red', 'yellow', 'unknown'] as NocStatus[]) if (list.includes(s)) return s;
  return list.length ? 'green' : 'unknown';
}

const HOST = /^[A-Za-z0-9.-]{1,253}$/;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const LOOKS_NUMERIC = /^[\d.]+$/;

/** Host name or IPv4 (no scheme, no port, no spaces). */
export function isValidHost(value: string): boolean {
  if (!HOST.test(value) || value.startsWith('-') || value.startsWith('.') || value.endsWith('.')) return false;
  const ip = IPV4.exec(value);
  if (ip) return ip.slice(1).every((n) => Number(n) <= 255);
  return !LOOKS_NUMERIC.test(value) && /[A-Za-z]/.test(value);
}

export interface NocTargetInput {
  kind: NocKind;
  name: string;
  /** Host / IP for ping; host or host:port for cert; full URL (https://…) for http. */
  target: string;
  /** Observaciones (optional, up to 500 characters). */
  notes: string;
  /** Expiration date typed by hand, yyyy-mm-dd or '' (2026-12-22). */
  expiresOn: string;
}

export const NOC_NOTES_MAX = 500;

export const DEFAULT_CERT_PORT = 443;

/** Splits «host» or «host:port» (certificates on other ports, 2026-12-22). Null when not valid. */
export function parseCertTarget(value: string): { host: string; port: number } | null {
  // eslint-disable-next-line security/detect-unsafe-regex -- anchored, one bounded optional group, linear
  const m = /^([^:]+)(?::(\d{1,5}))?$/.exec(value);
  if (!m || !isValidHost(m[1])) return null;
  const port = m[2] ? Number(m[2]) : DEFAULT_CERT_PORT;
  return port >= 1 && port <= 65535 ? { host: m[1], port } : null;
}

export function validateNocTarget(body: unknown): { ok: true; value: NocTargetInput } | { ok: false; error: string } {
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const kind = src.kind;
  if (!isNocKind(kind)) return { ok: false, error: 'Elija el tipo de monitoreo.' };
  const name = String(src.name ?? '').trim().slice(0, 120);
  const notes = String(src.notes ?? '').trim();
  if (notes.length > NOC_NOTES_MAX) return { ok: false, error: `Las observaciones admiten máximo ${NOC_NOTES_MAX} caracteres.` };
  const expiresOn = String(src.expiresOn ?? '').trim();
  if (expiresOn && !isIsoDate(expiresOn)) return { ok: false, error: 'La fecha de vencimiento no es válida.' };
  let target = String(src.target ?? '').trim();
  if (kind === 'http') {
    let url: URL;
    try {
      url = new URL(target);
    } catch {
      return { ok: false, error: 'Escriba la dirección completa, con https://' };
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, error: 'Solo direcciones http o https.' };
    if (!isValidHost(url.hostname)) return { ok: false, error: 'Dirección no válida.' };
    target = url.toString().slice(0, 300);
  } else {
    target = target.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
    if (kind === 'cert') {
      const parsed = parseCertTarget(target);
      if (!parsed) return { ok: false, error: 'Escriba un dominio o IP válido; si no usa el puerto 443, agréguelo (dominio.com:9449).' };
      target = parsed.port === DEFAULT_CERT_PORT ? parsed.host : `${parsed.host}:${parsed.port}`;
    } else if (!isValidHost(target)) {
      return { ok: false, error: 'Escriba un nombre de equipo, dominio o IP válido.' };
    }
  }
  return { ok: true, value: { kind, name: name || target, target, notes, expiresOn } };
}

/**
 * Automatic help-desk case when a service goes down (2026-12-01, Cristian Baldion).
 * Category / subcategory / activity / department are looked up by name so the
 * same code works in PRUEBAS and production.
 */
export const NOC_CASE = {
  subject: 'Validar Servicio Afectado',
  caseType: 'Incidente',
  priority: 'Alta',
  site: 'Administrativa',
  category: 'Soporte Area De Sistemas',
  subcategory: 'Validación de Servicios',
  activity: 'Revisión de servicios sede Admin',
  department: 'SISTEMAS',
} as const;

/** «Validar servicio afectado (<service data>) y restablecerlo», at most 1000 characters. */
export function nocCaseDescription(s: { name: string; kind: string; target: string; detail: string; detectedAt: Date }): string {
  const when = new Intl.DateTimeFormat('es-CO', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Bogota' }).format(s.detectedAt);
  const data = [s.name, nocKindLabel(s.kind), s.target, s.detail, `detectado caído el ${when}`]
    .map((v) => v.trim())
    .filter(Boolean)
    .join(' · ');
  const head = 'Validar servicio afectado (';
  const tail = ') y restablecerlo';
  return `${head}${data.slice(0, 1000 - head.length - tail.length)}${tail}`;
}

/** Uptime percent of a list of statuses (green and yellow count as up). */
export function uptimePercent(statuses: string[]): number | null {
  if (!statuses.length) return null;
  const up = statuses.filter((s) => s === 'green' || s === 'yellow').length;
  return Math.round((up / statuses.length) * 1000) / 10;
}
