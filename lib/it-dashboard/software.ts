/**
 * Dashboard TI - «Software» button: software and certificates of each company
 * (table it_software). Pure helpers: options, validation and expiry status.
 */

export const SOFTWARE_KINDS = [
  { value: 'software', label: 'Software' },
  { value: 'certificado', label: 'Certificado' },
  { value: 'dominio', label: 'Dominio' },
] as const;

/** Notices before the expiration date (2026-11-30): one month, two weeks and five days. */
export const NOTIFY_STAGES = [30, 15, 5] as const;
/** Widest notice window (kept for texts and the daily query). */
export const NOTIFY_DAYS_BEFORE = NOTIFY_STAGES[0];

/** Category of a software record (only for kind «software»). Only «licenciado» has renewals. */
export const SOFTWARE_CATEGORIES = [
  { value: 'licenciado', label: 'Licenciado' },
  { value: 'open_source', label: 'Open source' },
  { value: 'free', label: 'Free' },
  // In-house software (2026-12-23): same fields as open source.
  { value: 'development', label: 'Desarrollo' },
] as const;
export type SoftwareCategory = (typeof SOFTWARE_CATEGORIES)[number]['value'];
export const categoryLabel = (v: string | null | undefined) => SOFTWARE_CATEGORIES.find((c) => c.value === v)?.label ?? '';

/** Categories without purchase date or cost: free, open source and in-house development. */
export const hasNoPurchase = (kind: string, category: string) =>
  kind === 'software' && (category === 'free' || category === 'open_source' || category === 'development');

/**
 * Software records grouped by category, in the order of SOFTWARE_CATEGORIES (2026-12-23).
 * Every category is returned, even empty; «Sin categoría» only when some record has none.
 */
export function groupByCategory<T extends { category: string }>(items: T[]): Array<{ value: string; label: string; items: T[] }> {
  const groups: Array<{ value: string; label: string; items: T[] }> = SOFTWARE_CATEGORIES.map((c) => ({
    value: c.value,
    label: c.label,
    items: items.filter((i) => i.category === c.value),
  }));
  const rest = items.filter((i) => !SOFTWARE_CATEGORIES.some((c) => c.value === i.category));
  if (rest.length) groups.push({ value: '', label: 'Sin categoría', items: rest });
  return groups;
}

/** How often a certificate is generated again, in months (2026-12-23, Cristian Baldion). */
export const GENERATION_PERIODS = [
  { months: 1, label: 'Cada mes' },
  { months: 3, label: 'Cada 3 meses' },
  { months: 6, label: 'Cada 6 meses' },
  { months: 12, label: 'Anual' },
] as const;

/**
 * Next generation date of a certificate = generation date + period. It is always computed, never
 * stored. When the target month is shorter, the last day is used (January 31 + 1 month = February 28).
 */
export function nextGenerationDate(generationDate: string, months: number | null): string {
  if (!months || !isValidDate(generationDate)) return '';
  const [y, m, d] = generationDate.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

/** Max notification e-mails per item. */
export const MAX_NOTIFY_EMAILS = 10;

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** «a@x.com, b@y.com» or an array → clean, lower-case, unique list. */
export function parseEmailList(value: unknown): string[] {
  const raw = Array.isArray(value) ? value.map(String) : String(value ?? '').split(/[,;\s]+/);
  const out: string[] = [];
  for (const v of raw) {
    const e = v.trim().toLowerCase();
    if (e && !out.includes(e)) out.push(e);
  }
  return out;
}

export const isEmail = (value: string) => EMAIL.test(value) && value.length <= 254;

/**
 * License types (2026-11-30): paid → subscription (monthly / half-yearly /
 * yearly), perpetual or pay per use. Stored values stay short.
 */
export const LICENSE_TYPES = [
  { value: 'mensual', label: 'Suscripción mensual', group: 'Pago · Suscripción' },
  { value: 'semestral', label: 'Suscripción semestral', group: 'Pago · Suscripción' },
  { value: 'anual', label: 'Suscripción anual', group: 'Pago · Suscripción' },
  { value: 'perpetua', label: 'Perpetua', group: 'Pago' },
  { value: 'pago_por_uso', label: 'Pago por uso', group: 'Pago' },
] as const;

/** Select data grouped as Pago · Suscripción / Pago. */
export const LICENSE_TYPE_GROUPS = ['Pago · Suscripción', 'Pago'].map((group) => ({
  group,
  items: LICENSE_TYPES.filter((l) => l.group === group).map((l) => ({ value: l.value, label: l.label })),
}));

export type SoftwareKind = (typeof SOFTWARE_KINDS)[number]['value'];
export type LicenseType = (typeof LICENSE_TYPES)[number]['value'];

export interface SoftwareInput {
  companyId: number;
  kind: SoftwareKind;
  description: string;
  provider: string;
  purchaseDate: string; // YYYY-MM-DD or ''
  expirationDate: string; // YYYY-MM-DD or ''
  licenses: number | null;
  assignedTo: string;
  cost: number | null;
  licenseType: LicenseType | '';
  /** People notified NOTIFY_DAYS_BEFORE days before the expiration date. */
  notifyEmails: string[];
  /** Account e-mail used to register on the vendor platform (2026-11-27). */
  platformEmail: string;
  /** Only for kind software: licenciado / open_source / free (2026-11-30) / development (2026-12-23). */
  category: SoftwareCategory | '';
  /** Web page of the provider / vendor portal. */
  providerUrl: string;
  /** Current version or last update applied. */
  version: string;
  lastUpdateDate: string; // YYYY-MM-DD or ''
  /** Area (department) the software is assigned to. */
  areaId: number | null;
  /** Only for certificates: when it was generated, YYYY-MM-DD or '' (2026-12-23). */
  generationDate: string;
  /** Only for certificates: months until the next generation (GENERATION_PERIODS). */
  generationMonths: number | null;
}

export interface SoftwareItem extends SoftwareInput {
  id: number;
  company: string;
  updatedAt: string | null;
  updatedBy: string | null;
  /** Last notification sent (ISO). */
  noticeSentAt: string | null;
  area: string;
}

export const SOFTWARE_TEXT_LIMITS = { description: 300, provider: 100, assignedTo: 200, providerUrl: 300, version: 100 } as const;

/** True when the record has renewals (expiration date, notices, license type). */
export const hasRenewals = (kind: string, category: string) => kind !== 'software' || category === 'licenciado' || category === '';

/** Costo total = number of licenses × unit cost (2026-12-04). Null when either is missing. */
export function softwareTotalCost(licenses: number | string | null | undefined, unitCost: number | string | null | undefined): number | null {
  if (licenses === '' || licenses == null || unitCost === '' || unitCost == null) return null;
  const l = Number(licenses);
  const c = Number(unitCost);
  if (!Number.isFinite(l) || !Number.isFinite(c)) return null;
  return Math.round(l * c * 100) / 100;
}

export const kindLabel = (v: string | null | undefined) => SOFTWARE_KINDS.find((k) => k.value === v)?.label ?? '';
export const licenseTypeLabel = (v: string | null | undefined) =>
  LICENSE_TYPES.find((k) => k.value === v)?.label ?? '';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const asText = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());

function asNumber(v: unknown): number | null | 'bad' {
  if (v == null || (typeof v === 'string' && v.trim() === '')) return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\s/g, ''));
  return Number.isFinite(n) ? n : 'bad';
}

export type SoftwareValidation =
  | { ok: true; value: SoftwareInput }
  | { ok: false; errors: Partial<Record<keyof SoftwareInput, string>> };

/** Validates the body of POST /api/it-dashboard/software and PUT /api/it-dashboard/software/[id]. */
export function validateSoftwareInput(body: unknown): SoftwareValidation {
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const errors: Partial<Record<keyof SoftwareInput, string>> = {};

  const companyRaw = asNumber(src.companyId);
  const companyId = typeof companyRaw === 'number' && Number.isSafeInteger(companyRaw) && companyRaw > 0 ? companyRaw : 0;
  if (!companyId) errors.companyId = 'Elija la empresa';

  const kind = asText(src.kind);
  if (!SOFTWARE_KINDS.some((k) => k.value === kind)) errors.kind = 'Elija Software, Certificado o Dominio';

  const description = asText(src.description);
  if (!description) errors.description = 'Escriba la descripción';
  else if (description.length > SOFTWARE_TEXT_LIMITS.description)
    errors.description = `Máximo ${SOFTWARE_TEXT_LIMITS.description} caracteres`;

  const provider = asText(src.provider);
  if (provider.length > SOFTWARE_TEXT_LIMITS.provider) errors.provider = `Máximo ${SOFTWARE_TEXT_LIMITS.provider} caracteres`;

  const assignedTo = asText(src.assignedTo);
  if (assignedTo.length > SOFTWARE_TEXT_LIMITS.assignedTo)
    errors.assignedTo = `Máximo ${SOFTWARE_TEXT_LIMITS.assignedTo} caracteres`;

  const purchaseDate = asText(src.purchaseDate);
  if (purchaseDate && !isValidDate(purchaseDate)) errors.purchaseDate = 'Fecha no válida';
  const expirationDate = asText(src.expirationDate);
  if (expirationDate && !isValidDate(expirationDate)) errors.expirationDate = 'Fecha no válida';
  if (purchaseDate && expirationDate && !errors.purchaseDate && !errors.expirationDate && expirationDate < purchaseDate) {
    errors.expirationDate = 'No puede ser anterior a la fecha de compra';
  }

  const licensesRaw = asNumber(src.licenses);
  if (licensesRaw === 'bad' || (typeof licensesRaw === 'number' && (!Number.isInteger(licensesRaw) || licensesRaw < 0 || licensesRaw > 1_000_000))) {
    errors.licenses = 'Número entero de 0 en adelante';
  }
  const costRaw = asNumber(src.cost);
  if (costRaw === 'bad' || (typeof costRaw === 'number' && (costRaw < 0 || costRaw > 1e13))) {
    errors.cost = 'Valor no válido';
  }

  const licenseType = asText(src.licenseType);
  if (licenseType && !LICENSE_TYPES.some((l) => l.value === licenseType)) errors.licenseType = 'Tipo de licencia no válido';

  const category = kind === 'software' ? asText(src.category) : '';
  // Optional on the API (records made before 2026-11-30 have none); the form asks for it.
  if (category && !SOFTWARE_CATEGORIES.some((c) => c.value === category)) {
    errors.category = 'Elija Licenciado, Open source, Free o Desarrollo';
  }
  const providerUrl = asText(src.providerUrl);
  if (providerUrl.length > SOFTWARE_TEXT_LIMITS.providerUrl) errors.providerUrl = `Máximo ${SOFTWARE_TEXT_LIMITS.providerUrl} caracteres`;
  else if (providerUrl && !/^https?:\/\/[^\s]+\.[^\s]+$/i.test(providerUrl)) errors.providerUrl = 'Escriba la dirección completa, con https://';
  const version = asText(src.version);
  if (version.length > SOFTWARE_TEXT_LIMITS.version) errors.version = `Máximo ${SOFTWARE_TEXT_LIMITS.version} caracteres`;
  const lastUpdateDate = asText(src.lastUpdateDate);
  if (lastUpdateDate && !isValidDate(lastUpdateDate)) errors.lastUpdateDate = 'Fecha no válida';
  const areaRaw = asNumber(src.areaId);
  const areaId = typeof areaRaw === 'number' && Number.isSafeInteger(areaRaw) && areaRaw > 0 ? areaRaw : null;
  if (areaRaw === 'bad') errors.areaId = 'Área no válida';

  const isCertificate = kind === 'certificado';
  const generationDate = isCertificate ? asText(src.generationDate) : '';
  if (generationDate && !isValidDate(generationDate)) errors.generationDate = 'Fecha no válida';
  const monthsRaw = isCertificate ? asNumber(src.generationMonths) : null;
  if (monthsRaw != null && !GENERATION_PERIODS.some((p) => p.months === monthsRaw)) errors.generationMonths = 'Elija cada mes, 3 meses, 6 meses o anual';
  else if (monthsRaw != null && !generationDate) errors.generationDate = 'Escriba la fecha de generación para calcular la próxima';

  const platformEmail = asText(src.platformEmail).toLowerCase();
  if (platformEmail && !isEmail(platformEmail)) errors.platformEmail = 'Correo no válido';

  const notifyEmails = parseEmailList(src.notifyEmails);
  const badEmail = notifyEmails.find((e) => !isEmail(e));
  if (badEmail) errors.notifyEmails = `Correo no válido: ${badEmail}`;
  else if (notifyEmails.length > MAX_NOTIFY_EMAILS) errors.notifyEmails = `Máximo ${MAX_NOTIFY_EMAILS} correos`;
  else if (notifyEmails.length && !expirationDate) errors.notifyEmails = 'Para notificar se necesita la fecha de vencimiento';

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      companyId,
      kind: kind as SoftwareKind,
      description,
      provider,
      purchaseDate,
      expirationDate,
      licenses: licensesRaw as number | null,
      assignedTo,
      cost: costRaw === null ? null : Math.round((costRaw as number) * 100) / 100,
      licenseType: licenseType as LicenseType | '',
      notifyEmails,
      platformEmail,
      category: category as SoftwareCategory | '',
      providerUrl,
      version,
      lastUpdateDate,
      areaId,
      generationDate,
      generationMonths: monthsRaw as number | null,
    },
  };
}

/**
 * Stage due today (30, 15 or 5 days before) or null. A stage is sent once per
 * expiration date: lastStage is the smallest stage already sent for it.
 */
export function dueNoticeStage(
  item: { expirationDate: string; notifyEmails: string[]; noticeSentFor: string | null; noticeStage: number | null },
  todayIso: string
): number | null {
  if (!item.expirationDate || item.notifyEmails.length === 0) return null;
  const d = daysUntil(item.expirationDate, todayIso);
  if (d < 0 || d > NOTIFY_STAGES[0]) return null;
  const stage = [...NOTIFY_STAGES].reverse().find((s) => d <= s)!;
  const sameDate = item.noticeSentFor != null && item.noticeSentFor.slice(0, 10) === item.expirationDate.slice(0, 10);
  if (sameDate && item.noticeStage != null && item.noticeStage <= stage) return null;
  return stage;
}

/** Whole days from today (Bogotá date, YYYY-MM-DD) to the expiration date. */
export function daysUntil(expirationDate: string, todayIso: string): number {
  const exp = Date.parse(`${expirationDate.slice(0, 10)}T00:00:00Z`);
  const t = Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`);
  return Math.round((exp - t) / 86400000);
}

/**
 * True when the item must be notified today: it expires within the next
 * NOTIFY_DAYS_BEFORE days (and has not expired) and no notice was sent yet for
 * this expiration date (a renewal with a new date arms it again; a missed run
 * still sends it on the following days).
 */
export function needsExpiryNotice(
  item: { expirationDate: string; notifyEmails: string[]; noticeSentFor: string | null; noticeStage?: number | null },
  todayIso: string
): boolean {
  return dueNoticeStage({ ...item, noticeStage: item.noticeStage ?? (item.noticeSentFor ? 5 : null) }, todayIso) != null;
}

export type ExpiryState = 'expired' | 'soon' | 'ok' | 'none';

/** Days before the expiration date that count as «por vencer». */
export const EXPIRY_WARNING_DAYS = 30;

export function expiryState(expirationDate: string | null | undefined, today: Date = new Date()): ExpiryState {
  if (!expirationDate) return 'none';
  const exp = new Date(`${expirationDate.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(exp)) return 'none';
  const t = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const days = Math.round((exp - t) / 86400000);
  if (days < 0) return 'expired';
  if (days <= EXPIRY_WARNING_DAYS) return 'soon';
  return 'ok';
}
