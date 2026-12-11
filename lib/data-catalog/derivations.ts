/**
 * Approved code calculations a catalog field may use ("derivation"). Pure.
 *
 * Some values cannot be expressed as a plain view column because the rule lives in the app
 * (e.g. the SLA clock: business hours, Colombian holidays, pauses, Bogotá time). The view
 * exposes the INPUT columns; the field names the derivation; the app computes the value per
 * row with the same code the rest of SynerLink uses. Adding a derivation is a code change
 * (reviewed); USING one is configuration.
 */
import { DUE_BUCKET_LABEL, DUE_BUCKETS, type DueBucket } from '../requests-general/sla';
import { slaOfRow } from '../my-dashboards/sources/my-requests';
import type { FieldDataType, FieldKind } from './types';

export interface DerivationDef {
  key: string;
  label: string;
  kind: FieldKind;
  dataType: FieldDataType;
  /** View columns the calculation reads (checked against sys.columns; never sent to the browser). */
  inputs: readonly string[];
  /** Fixed display order of the values (dimensions), e.g. SLA buckets. */
  order?: readonly string[];
  compute(row: Record<string, unknown>, now: Date): string | number | null;
  /**
   * Optional block parameter this derivation adds to the source (e.g. `sla: "overdue,due_soon"`):
   * pattern of the value and the fixed filter it becomes.
   */
  param?: { name: string; pattern: RegExp; help: string; toFilterValues(value: string): string[] };
}

const SLA_INPUTS = ['created_at', 'status_req', 'sla_value', 'sla_unit', 'sla_warn_pct', 'sla_pauses'] as const;
/** Same literal as SLA_PARAM in lib/my-dashboards/sources/my-requests.ts. */
const SLA_PARAM_PATTERN = /^(overdue|due_today|due_soon|on_time|paused|no_sla)(,(overdue|due_today|due_soon|on_time|paused|no_sla)){0,5}$/;
const SLA_ORDER: readonly string[] = DUE_BUCKETS.map((b) => DUE_BUCKET_LABEL[b]);

const slaParam = {
  name: 'sla',
  pattern: SLA_PARAM_PATTERN,
  help: 'sla: fixed block filter by SLA bucket "overdue" | "due_today" | "due_soon" | "on_time" | "paused" | "no_sla" (several joined with ",")',
  toFilterValues(value: string): string[] {
    if (!SLA_PARAM_PATTERN.test(value)) return [];
    return [...new Set(value.split(',') as DueBucket[])].map((b) => DUE_BUCKET_LABEL[b]);
  },
};

export const DERIVATIONS: ReadonlyMap<string, DerivationDef> = new Map(
  (
    [
      {
        key: 'request_sla_status',
        label: 'ANS de la solicitud (mismo reloj que la bandeja)',
        kind: 'dimension',
        dataType: 'text',
        inputs: SLA_INPUTS,
        order: SLA_ORDER,
        compute: (row, now) => slaOfRow(row, now).sla_status,
        param: slaParam,
      },
      {
        key: 'request_days_to_due',
        label: 'Días para vencer el ANS (negativo = vencida)',
        kind: 'measure',
        dataType: 'number',
        inputs: SLA_INPUTS,
        compute: (row, now) => slaOfRow(row, now).days_to_due,
      },
    ] satisfies DerivationDef[]
  ).map((d) => [d.key, d])
);

export function derivationOf(key: string | null | undefined): DerivationDef | undefined {
  return key ? DERIVATIONS.get(key) : undefined;
}
