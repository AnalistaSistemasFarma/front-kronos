/**
 * Prompt-injection source registry — pure validation (no database).
 *
 * Agents report sources (domains, URLs, senders, files…) whose content carried
 * hidden instructions aimed at AI agents. Each report becomes an
 * agent_audit_finding row with rule_code 'prompt_injection'. Everything that
 * arrives here is untrusted text: it is trimmed, stripped of control
 * characters and capped before it reaches the database or the UI.
 */

export const INJECTION_RULE_CODE = 'prompt_injection';

/** Maximum request body accepted by the endpoint. */
export const MAX_INJECTION_BODY_BYTES = 16 * 1024;

/** A finding resolved by a person is not reopened automatically for this long. */
export const REOPEN_SUPPRESSION_MS = 30 * 24 * 60 * 60 * 1000;

export const SOURCE_TYPES = ['domain', 'url', 'sender', 'file', 'request', 'other'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/** Severity as reported by agents (same vocabulary as the vulnerability panel). */
export const REPORTED_SEVERITIES = ['critica', 'alta', 'media', 'baja'] as const;
export type ReportedSeverity = (typeof REPORTED_SEVERITIES)[number];

/** Severity stored in agent_audit_finding (vocabulary of that table). */
export type StoredSeverity = 'critico' | 'alto' | 'medio' | 'bajo';

// Built from pairs so the Spanish severity words stay string literals (data, not identifiers).
const SEVERITY_TO_STORED: Record<string, StoredSeverity> = Object.fromEntries([
  ['critica', 'critico'],
  ['critico', 'critico'],
  ['alta', 'alto'],
  ['alto', 'alto'],
  ['media', 'medio'],
  ['medio', 'medio'],
  ['baja', 'bajo'],
  ['bajo', 'bajo'],
] as const);

const SEVERITY_WEIGHT: Record<StoredSeverity, number> = { critico: 4, alto: 3, medio: 2, bajo: 1 };

export const MAX_SOURCE = 180;
export const MAX_SUBJECT = 200;
export const MAX_REASONS = 12;
export const MAX_REASON_LENGTH = 40;
export const MAX_EXCERPT = 80;
export const MAX_TOOL = 80;
export const MAX_REPORTED_BY = 60;
export const MAX_AGENT_CODE = 60;
export const MAX_DETAIL = 1000;
export const MAX_TITLE = 300;

const REASON_PATTERN = /^[a-z0-9_:-]+$/;
const AGENT_CODE_PATTERN = /^[A-Za-z0-9_.-]+$/;
// C0/C1 control characters, DEL, and bidi / zero-width formatting characters
// (used to hide instructions inside otherwise innocent text).
const CONTROL_CHARS = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2064\\u2066-\\u2069\\ufeff]', 'g');

export class InjectionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InjectionValidationError';
  }
}

export interface InjectionReport {
  sourceType: SourceType;
  source: string;
  severity: StoredSeverity;
  score: number;
  reasons: string[];
  excerpt: string | null;
  tool: string | null;
  reportedBy: string | null;
  /** Requested agent code; only honored for the collector key (the route decides). */
  agentCode: string | null;
}

/** Removes control/invisible characters, collapses whitespace and trims. */
export function sanitizeText(value: string): string {
  return value.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();
}

function optionalText(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new InjectionValidationError(`El campo "${field}" debe ser texto.`);
  const clean = sanitizeText(value);
  if (!clean) return null;
  return clean.slice(0, max);
}

export function toStoredSeverity(value: unknown): StoredSeverity {
  const s = typeof value === 'string' ? SEVERITY_TO_STORED[value.trim().toLowerCase()] : undefined;
  if (!s) throw new InjectionValidationError('La severidad debe ser critica, alta, media o baja.');
  return s;
}

export function severityWeight(value: string): number {
  return SEVERITY_WEIGHT[value as StoredSeverity] ?? 0;
}

/** Subject stored in agent_audit_finding: `${sourceType}:${source}`, capped. */
export function buildSubject(sourceType: SourceType, source: string): string {
  return `${sourceType}:${source}`.slice(0, MAX_SUBJECT);
}

/** Splits a stored subject back into type and source. */
export function parseSubject(subject: string): { sourceType: SourceType; source: string } {
  const i = subject.indexOf(':');
  const type = i > 0 ? subject.slice(0, i) : '';
  if ((SOURCE_TYPES as readonly string[]).includes(type)) {
    return { sourceType: type as SourceType, source: subject.slice(i + 1) };
  }
  return { sourceType: 'other', source: subject };
}

export function buildTitle(source: string): string {
  return `Fuente con instrucciones ocultas para agentes: ${source}`.slice(0, MAX_TITLE);
}

export interface InjectionDetail {
  score: number;
  reasons: string[];
  tool: string | null;
  reportedBy: string | null;
  excerpt: string | null;
}

/** Compact JSON detail, guaranteed to fit in agent_audit_finding.detail. */
export function buildDetail(r: InjectionDetail): string {
  const base = { score: r.score, reasons: r.reasons, tool: r.tool, reportedBy: r.reportedBy, excerpt: r.excerpt };
  let json = JSON.stringify(base);
  if (json.length <= MAX_DETAIL) return json;
  json = JSON.stringify({ ...base, excerpt: null });
  if (json.length <= MAX_DETAIL) return json;
  return JSON.stringify({ score: r.score, reasons: r.reasons.slice(0, 4), tool: null, reportedBy: null, excerpt: null }).slice(0, MAX_DETAIL);
}

/** Reads a stored detail; tolerant of rows written by other means. */
export function parseDetail(detail: string | null): InjectionDetail | null {
  if (!detail) return null;
  try {
    const d = JSON.parse(detail) as Partial<InjectionDetail>;
    return {
      score: typeof d.score === 'number' ? d.score : 0,
      reasons: Array.isArray(d.reasons) ? d.reasons.filter((x): x is string => typeof x === 'string') : [],
      tool: typeof d.tool === 'string' ? d.tool : null,
      reportedBy: typeof d.reportedBy === 'string' ? d.reportedBy : null,
      excerpt: typeof d.excerpt === 'string' ? d.excerpt : null,
    };
  } catch {
    return null;
  }
}

/**
 * A finding a person marked as resolved stays resolved for 30 days, even if
 * agents keep reporting the same source (false positive or already handled).
 */
export function isReopenSuppressed(status: string, resolvedAt: Date | null, now: Date): boolean {
  if (status !== 'resuelto' || !resolvedAt) return false;
  return now.getTime() - resolvedAt.getTime() < REOPEN_SUPPRESSION_MS;
}

/** Strict validation of a POST body. Throws InjectionValidationError. */
export function parseInjectionReport(body: unknown): InjectionReport {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new InjectionValidationError('El cuerpo debe ser un objeto JSON.');
  }
  const b = body as Record<string, unknown>;

  if (typeof b.sourceType !== 'string' || !(SOURCE_TYPES as readonly string[]).includes(b.sourceType)) {
    throw new InjectionValidationError(`El tipo de fuente debe ser uno de: ${SOURCE_TYPES.join(', ')}.`);
  }
  const sourceType = b.sourceType as SourceType;

  if (typeof b.source !== 'string') throw new InjectionValidationError('La fuente es obligatoria.');
  const source = sanitizeText(b.source);
  if (!source) throw new InjectionValidationError('La fuente es obligatoria.');
  if (source.length > MAX_SOURCE) {
    throw new InjectionValidationError(`La fuente no puede pasar de ${MAX_SOURCE} caracteres.`);
  }

  const severity = toStoredSeverity(b.severity);

  if (typeof b.score !== 'number' || !Number.isInteger(b.score) || b.score < 0 || b.score > 100) {
    throw new InjectionValidationError('El puntaje debe ser un entero entre 0 y 100.');
  }

  if (!Array.isArray(b.reasons)) throw new InjectionValidationError('Los motivos deben ser una lista.');
  if (b.reasons.length > 50) throw new InjectionValidationError('Demasiados motivos.');
  const reasons: string[] = [];
  for (const r of b.reasons) {
    if (typeof r !== 'string') throw new InjectionValidationError('Cada motivo debe ser texto.');
    const code = r.trim().toLowerCase();
    if (!code || code.length > MAX_REASON_LENGTH || !REASON_PATTERN.test(code)) {
      throw new InjectionValidationError(
        `Cada motivo debe ser un código corto (máximo ${MAX_REASON_LENGTH} caracteres: a-z, 0-9, _ : -).`
      );
    }
    if (!reasons.includes(code)) reasons.push(code);
  }
  if (reasons.length > MAX_REASONS) {
    throw new InjectionValidationError(`Máximo ${MAX_REASONS} motivos distintos.`);
  }

  const excerpt = optionalText(b.excerpt, 'excerpt', MAX_EXCERPT);
  const tool = optionalText(b.tool, 'tool', MAX_TOOL);
  const reportedBy = optionalText(b.reportedBy, 'reportedBy', MAX_REPORTED_BY);

  let agentCode: string | null = null;
  if (b.agentCode !== undefined && b.agentCode !== null) {
    if (typeof b.agentCode !== 'string') throw new InjectionValidationError('El código del agente debe ser texto.');
    const code = b.agentCode.trim();
    if (code) {
      if (code.length > MAX_AGENT_CODE || !AGENT_CODE_PATTERN.test(code)) {
        throw new InjectionValidationError('El código del agente no es válido.');
      }
      agentCode = code;
    }
  }

  return { sourceType, source, severity, score: b.score, reasons, excerpt, tool, reportedBy, agentCode };
}

export type FindingStatus = 'abierto' | 'resuelto';

/** PATCH body: { id } or { ids }, plus the new status. */
export function parseStatusChange(body: unknown): { ids: number[]; status: FindingStatus } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new InjectionValidationError('El cuerpo debe ser un objeto JSON.');
  }
  const b = body as Record<string, unknown>;
  if (b.status !== 'resuelto' && b.status !== 'abierto') {
    throw new InjectionValidationError('El estado debe ser "resuelto" o "abierto".');
  }
  const raw = b.ids !== undefined ? b.ids : [b.id];
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 200) {
    throw new InjectionValidationError('Indique el id del hallazgo (o una lista de hasta 200).');
  }
  const ids: number[] = [];
  for (const v of raw) {
    if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) {
      throw new InjectionValidationError('Cada id debe ser un entero positivo.');
    }
    if (!ids.includes(v)) ids.push(v);
  }
  return { ids, status: b.status };
}

export interface RegistryRow {
  id: number;
  subject: string;
  severity: string;
  detail: string | null;
  firstSeenAt: Date;
  lastSeenAt: Date;
  agentCode: string;
}

export interface RegistryEntry {
  sourceType: SourceType;
  source: string;
  severity: string;
  firstSeenAt: string;
  lastSeenAt: string;
  agents: string[];
  reasons: string[];
  count: number;
  /** Finding ids behind this entry (used by the panel to mark them handled). */
  ids: number[];
}

/** Groups open findings by subject into the fleet registry (most severe / most recent first). */
export function aggregateRegistry(rows: RegistryRow[]): RegistryEntry[] {
  const map = new Map<string, RegistryEntry & { first: number; last: number }>();
  for (const r of rows) {
    const reasons = parseDetail(r.detail)?.reasons ?? [];
    let e = map.get(r.subject);
    if (!e) {
      const { sourceType, source } = parseSubject(r.subject);
      e = {
        sourceType,
        source,
        severity: r.severity,
        firstSeenAt: '',
        lastSeenAt: '',
        agents: [],
        reasons: [],
        count: 0,
        ids: [],
        first: r.firstSeenAt.getTime(),
        last: r.lastSeenAt.getTime(),
      };
      map.set(r.subject, e);
    }
    if (severityWeight(r.severity) > severityWeight(e.severity)) e.severity = r.severity;
    e.first = Math.min(e.first, r.firstSeenAt.getTime());
    e.last = Math.max(e.last, r.lastSeenAt.getTime());
    if (!e.agents.includes(r.agentCode)) e.agents.push(r.agentCode);
    for (const reason of reasons) {
      if (e.reasons.length >= MAX_REASONS) break;
      if (!e.reasons.includes(reason)) e.reasons.push(reason);
    }
    e.count += 1;
    e.ids.push(r.id);
  }
  return [...map.values()]
    .map(({ first, last, ...e }) => ({
      ...e,
      agents: [...e.agents].sort(),
      firstSeenAt: new Date(first).toISOString(),
      lastSeenAt: new Date(last).toISOString(),
    }))
    .sort((a, b) => severityWeight(b.severity) - severityWeight(a.severity) || b.lastSeenAt.localeCompare(a.lastSeenAt));
}
