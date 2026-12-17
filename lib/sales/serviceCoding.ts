/**
 * Service codes for sales offers (enabled per company with sales_company_config.service_coding_enabled).
 *
 * The 10-digit service code is: type (1) + client (2) + site (2) + category (2) + service (3).
 *   - client: the business partner "Additional ID" in SAP (OCRD.AddID), two digits;
 *   - site: "Address name 2" of the ship-to address in SAP (CRD1.Address2), two digits;
 *   - category + service: the 5-digit item code (for example 10903);
 *   - type: derived from the category with the company rule (for example "10=1;*=2").
 * The code goes at the start of the line description, so it is printed on the invoice and on sales reports.
 *
 * Everything in this file is PURE (no database, no network): the form and the server share it.
 */

export const SERVICE_CODE_LENGTH = 10;
/** Default type rule: category 10 is calibration (type 1); any other category is qualification (type 2). */
export const DEFAULT_TYPE_RULE = '10=1;*=2';

const TWO_DIGITS = /^\d{2}$/;
const SERVICE_ITEM = /^(\d{2})(\d{3})$/;
const CODE_PREFIX = /^\s*\d{10}(?:\s+|$)/;

export interface TypeRule {
  byCategory: Record<string, string>;
  fallback: string | null;
}

/** Parses "10=1;*=2" (category=type pairs; "*" is any other category). Invalid pairs are ignored. */
export function parseTypeRule(text: string | null | undefined): TypeRule {
  const rule: TypeRule = { byCategory: {}, fallback: null };
  for (const pair of String(text ?? '').split(/[;,]/)) {
    const [k, v] = pair.split('=').map((x) => x.trim());
    if (!k || !/^\d$/.test(v ?? '')) continue;
    if (k === '*') rule.fallback = v;
    else if (TWO_DIGITS.test(k)) rule.byCategory[k] = v;
  }
  return rule;
}

/** Category (2) and service (3) of a 5-digit service item code, or null if the item is not a coded service. */
export function serviceParts(itemCode: unknown): { category: string; service: string } | null {
  const m = SERVICE_ITEM.exec(String(itemCode ?? '').trim());
  return m ? { category: m[1], service: m[2] } : null;
}

export function serviceType(category: string, rule: TypeRule): string | null {
  return rule.byCategory[category] ?? rule.fallback;
}

/** 2-digit code or null (blank, spaces or anything that is not exactly two digits). */
export function twoDigitCode(value: unknown): string | null {
  const v = String(value ?? '').trim();
  return TWO_DIGITS.test(v) ? v : null;
}

export function buildServiceCode(p: { type: string; clientCode: string; siteCode: string; itemCode: string }): string {
  const code = `${p.type}${p.clientCode}${p.siteCode}${String(p.itemCode).trim()}`;
  if (!/^\d{10}$/.test(code)) throw new Error(`Invalid service code parts: ${code}`);
  return code;
}

/** Removes a leading 10-digit code (so saving a draft again does not stack codes). */
export function stripServiceCode(description: unknown): string {
  return String(description ?? '').replace(CODE_PREFIX, '').trim();
}

/** "1060110903 VERIFICACION DE MANOMETROS": the code, one space and the description (max 200 like the form). */
export function withServiceCode(code: string, description: unknown): string {
  const rest = stripServiceCode(description);
  return (rest ? `${code} ${rest}` : code).slice(0, 200);
}

// ---------------------------------------------------------------------------
// Client and sites (read from the SAP business partner)
// ---------------------------------------------------------------------------

export interface ServiceSite {
  /** SAP ship-to address name (goes to ShipToCode). */
  shipToCode: string;
  siteCode: string;
  street: string;
  city: string;
}

export interface ClientSites {
  clientCode: string | null;
  sites: ServiceSite[];
  /** Site codes used by more than one ship-to address of the same client. */
  duplicates: string[];
  /** Ship-to addresses with "Address name 2" filled but not two digits (for example "1" or "A1"). */
  invalid: { shipToCode: string; value: string }[];
}

const s = (v: unknown) => (v == null ? '' : String(v).trim());

/** Client code and coded sites of a business partner (Service Layer BusinessPartners with BPAddresses). */
export function clientSites(bp: Record<string, unknown> | null | undefined): ClientSites {
  const addresses = ((bp?.BPAddresses as Record<string, unknown>[] | undefined) ?? []).filter((a) => s(a.AddressType) === 'bo_ShipTo');
  const sites: ServiceSite[] = [];
  const invalid: { shipToCode: string; value: string }[] = [];
  for (const a of addresses) {
    const raw = s(a.AddressName2);
    if (!raw) continue;
    const code = twoDigitCode(raw);
    if (!code) {
      invalid.push({ shipToCode: s(a.AddressName), value: raw });
      continue;
    }
    sites.push({ shipToCode: s(a.AddressName), siteCode: code, street: s(a.Street), city: s(a.City) });
  }
  sites.sort((x, y) => x.siteCode.localeCompare(y.siteCode) || x.shipToCode.localeCompare(y.shipToCode));
  const count = new Map<string, number>();
  for (const x of sites) count.set(x.siteCode, (count.get(x.siteCode) ?? 0) + 1);
  const duplicates = [...count.entries()].filter(([, n]) => n > 1).map(([c]) => c);
  return { clientCode: twoDigitCode(bp?.AdditionalID), sites, duplicates, invalid };
}

// ---------------------------------------------------------------------------
// Discounts (dbo.sales_service_discount)
// ---------------------------------------------------------------------------

export interface DiscountRule {
  id?: number;
  clientCode: string;
  /** Two-digit category, or null for every category of the client. */
  category: string | null;
  percent: number;
  /** YYYY-MM-DD. */
  validFrom: string;
  /** YYYY-MM-DD, inclusive; null = no end. */
  validTo: string | null;
  /** Only active (approved) rules apply. */
  status?: 'pending' | 'active' | 'inactive';
}

export function isRuleValid(r: DiscountRule, today: string): boolean {
  return (r.status ?? 'active') === 'active' && r.validFrom <= today && (r.validTo == null || r.validTo >= today);
}

/**
 * Discount for a client and category on a date: the rule for that category wins over the "all categories" rule;
 * among rules of the same kind, the one that started last wins. No valid rule = 0 (no discount).
 */
export function pickDiscount(rules: DiscountRule[], clientCode: string, category: string, today: string): number {
  const valid = rules.filter((r) => r.clientCode === clientCode && isRuleValid(r, today));
  const best = (xs: DiscountRule[]) => [...xs].sort((a, b) => b.validFrom.localeCompare(a.validFrom) || (b.id ?? 0) - (a.id ?? 0))[0];
  const specific = best(valid.filter((r) => r.category === category));
  const general = best(valid.filter((r) => r.category == null));
  const pct = Number((specific ?? general)?.percent ?? 0);
  return Number.isFinite(pct) && pct > 0 ? Math.min(100, pct) : 0;
}

/** Errors of a new or edited rule (the config screen and the API share it). */
export function validateDiscountRule(r: Partial<DiscountRule> & { approvedBy?: string }): { field: string; error: string }[] {
  const e: { field: string; error: string }[] = [];
  if (!twoDigitCode(r.clientCode)) e.push({ field: 'clientCode', error: 'El código de cliente debe tener 2 dígitos.' });
  if (r.category != null && !twoDigitCode(r.category)) e.push({ field: 'category', error: 'La categoría debe tener 2 dígitos o ser «Todas».' });
  const pct = Number(r.percent);
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) e.push({ field: 'percent', error: 'El descuento debe ser mayor que 0 y máximo 100 %.' });
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (!date.test(String(r.validFrom ?? ''))) e.push({ field: 'validFrom', error: 'Indique la fecha desde.' });
  if (r.validTo != null && !date.test(String(r.validTo))) e.push({ field: 'validTo', error: 'La fecha hasta no es válida.' });
  if (r.validTo != null && r.validFrom && r.validTo < r.validFrom) e.push({ field: 'validTo', error: 'La fecha hasta no puede ser anterior a la fecha desde.' });
  if (!String(r.approvedBy ?? '').trim()) e.push({ field: 'approvedBy', error: 'Indique quién aprobó el descuento.' });
  return e;
}

// ---------------------------------------------------------------------------
// Offer lines
// ---------------------------------------------------------------------------

export interface CodedLineInput {
  ItemCode: string;
  ItemDescription?: string;
  DiscountPercent?: number | null;
}

export interface ServiceCodingInput<L extends CodedLineInput> {
  bp: Record<string, unknown>;
  shipToCode: string | null | undefined;
  lines: L[];
  /** Base description per line (the item name or the typed text); the code is added in front. */
  descriptions: (string | null | undefined)[];
  typeRule: TypeRule;
  discounts: DiscountRule[];
  today: string;
}

export interface ServiceCodingResult<L> {
  lines: L[];
  errors: { field: string; error: string }[];
  clientCode: string | null;
  siteCode: string | null;
}

export const MSG_CLIENT_WITHOUT_CODE = 'Cliente sin código de servicio: en SAP, el socio de negocio no tiene el ID adicional de 2 dígitos.';
export const MSG_SITE_WITHOUT_CODE = 'Sede sin código: elija una sede del cliente (dirección de entrega con «Nombre de dirección 2» de 2 dígitos).';
export const MSG_CLIENT_WITHOUT_SITES = 'El cliente no tiene sedes con código en SAP («Nombre de dirección 2» en las direcciones de entrega).';

/**
 * Checks client and site, then sets on each line the 10-digit code (start of the description) and the automatic
 * discount (the typed value is ignored). Lines come back in the same order. PURE.
 */
export function applyServiceCoding<L extends CodedLineInput>(input: ServiceCodingInput<L>): ServiceCodingResult<L> {
  const errors: { field: string; error: string }[] = [];
  const cs = clientSites(input.bp);
  if (!cs.clientCode) errors.push({ field: 'CardCode', error: MSG_CLIENT_WITHOUT_CODE });
  if (!cs.sites.length) errors.push({ field: 'ShipToCode', error: MSG_CLIENT_WITHOUT_SITES });
  if (cs.duplicates.length) {
    errors.push({ field: 'ShipToCode', error: `El cliente tiene sedes con el mismo código en SAP (${cs.duplicates.join(', ')}). Corrija «Nombre de dirección 2» antes de crear la oferta.` });
  }
  const site = cs.sites.find((x) => x.shipToCode === String(input.shipToCode ?? '').trim());
  if (cs.sites.length && !site) errors.push({ field: 'ShipToCode', error: MSG_SITE_WITHOUT_CODE });

  const lines = input.lines.map((l, i) => {
    const parts = serviceParts(l.ItemCode);
    if (!parts) {
      errors.push({ field: `DocumentLines[${i}].ItemCode`, error: `El artículo ${l.ItemCode || '(vacío)'} no es un servicio codificado (5 dígitos: categoría + servicio).` });
      return l;
    }
    const type = serviceType(parts.category, input.typeRule);
    if (!type) {
      errors.push({ field: `DocumentLines[${i}].ItemCode`, error: `La categoría ${parts.category} no tiene tipo de servicio configurado.` });
      return l;
    }
    if (!cs.clientCode || !site) return l;
    const code = buildServiceCode({ type, clientCode: cs.clientCode, siteCode: site.siteCode, itemCode: l.ItemCode });
    const discount = pickDiscount(input.discounts, cs.clientCode, parts.category, input.today);
    return { ...l, ItemDescription: withServiceCode(code, input.descriptions[i] ?? l.ItemDescription), DiscountPercent: discount || null };
  });
  return { lines, errors, clientCode: cs.clientCode, siteCode: site?.siteCode ?? null };
}

/** What the offer form shows for a company (only companies with service coding get the Meditrack pieces). */
export function offerFormLayout(options: { allowLineDiscount?: boolean; serviceCoding?: boolean } | null | undefined) {
  const coding = Boolean(options?.serviceCoding);
  return {
    showSiteSelect: coding,
    showServiceCode: coding,
    discountMode: coding ? ('automatic' as const) : options?.allowLineDiscount ? ('manual' as const) : ('none' as const),
  };
}
