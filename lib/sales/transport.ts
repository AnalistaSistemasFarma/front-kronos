import { odataString } from '../purchases/drafts';

/**
 * Transport type of a sales item (cold chain or dry), read from the item master data.
 * OLP keeps it in the user field OITM.U_IT_TipoTransporte (FRIO / SECO) and the storage
 * temperature in OITM.U_IT_Temperatura. Companies without that field simply do not show it.
 */
export type TransportType = 'FRIO' | 'SECO';
export type TransportSummary = TransportType | 'MIXTO' | null;

export interface ItemTransport {
  transport: TransportType | null;
  temperature: string | null;
}

export const TRANSPORT_FIELD = 'IT_TipoTransporte';
export const TRANSPORT_FIELD_TABLE = 'OITM';
/** SAP user field names (external contract). */
export const SAP_TRANSPORT_FIELD = `U_${TRANSPORT_FIELD}`;
export const SAP_TEMPERATURE_FIELD = 'U_IT_Temperatura';
/** Max item codes per Service Layer query (keeps the URL short). */
export const TRANSPORT_CHUNK = 20;
/** Max item codes per request to the API. */
export const TRANSPORT_MAX_CODES = 500;

export function normalizeTransport(value: unknown): TransportType | null {
  const v = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  if (v === 'FRIO') return 'FRIO';
  if (v === 'SECO') return 'SECO';
  return null;
}

/** One transport type for the whole document: FRIO, SECO, MIXTO when both appear, or null. */
export function transportSummary(types: (TransportType | null | undefined)[]): TransportSummary {
  const set = new Set(types.filter((t): t is TransportType => t === 'FRIO' || t === 'SECO'));
  if (set.size === 0) return null;
  if (set.size > 1) return 'MIXTO';
  return [...set][0];
}

export function transportCounts(types: (TransportType | null | undefined)[]) {
  return {
    frio: types.filter((t) => t === 'FRIO').length,
    seco: types.filter((t) => t === 'SECO').length,
  };
}

/** Unique, trimmed, non-empty item codes, capped at TRANSPORT_MAX_CODES. */
export function uniqueCodes(codes: unknown[]): string[] {
  const out = new Set<string>();
  for (const c of codes) {
    const v = String(c ?? '').trim();
    if (v) out.add(v);
    if (out.size >= TRANSPORT_MAX_CODES) break;
  }
  return [...out];
}

/** Service Layer paths that read the transport fields for the given codes, in chunks. */
export function transportItemPaths(codes: string[]): string[] {
  const paths: string[] = [];
  for (let i = 0; i < codes.length; i += TRANSPORT_CHUNK) {
    const filter = codes
      .slice(i, i + TRANSPORT_CHUNK)
      .map((c) => `ItemCode eq ${odataString(c)}`)
      .join(' or ');
    paths.push(`Items?$select=ItemCode,${SAP_TRANSPORT_FIELD},${SAP_TEMPERATURE_FIELD}&$filter=${filter}`);
  }
  return paths;
}

export function transportFieldPath(): string {
  return `UserFieldsMD?$select=Name&$filter=TableName eq '${TRANSPORT_FIELD_TABLE}' and Name eq '${TRANSPORT_FIELD}'`;
}

export function toItemTransport(row: Record<string, unknown>): ItemTransport {
  const temperature = String(row[SAP_TEMPERATURE_FIELD] ?? '').trim();
  return {
    transport: normalizeTransport(row[SAP_TRANSPORT_FIELD]),
    temperature: temperature && temperature.toUpperCase() !== 'N/A' ? temperature : null,
  };
}

export const TRANSPORT_LABELS: Record<TransportType | 'MIXTO', string> = {
  FRIO: 'Frío',
  SECO: 'Seco',
  MIXTO: 'Mixto (frío y seco)',
};
