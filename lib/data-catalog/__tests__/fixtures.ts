import type { CatalogField, CatalogSourceConfig } from '../types';

let nextId = 1;
export function field(over: Partial<CatalogField> & Pick<CatalogField, 'key'>): CatalogField {
  return {
    id: nextId++,
    columnName: over.key,
    derivation: null,
    label: over.key,
    kind: 'dimension',
    dataType: 'text',
    allowedAggs: [],
    defaultAgg: null,
    sensitivity: 'normal',
    filterable: true,
    groupable: true,
    list: true,
    hierarchies: [],
    format: 'text',
    sortOrder: nextId * 10,
    ...over,
  };
}

/** Same shape as the seed of vw_dashboard_my_requests (2026-12-10-data-catalog-seed-TEST.sql). */
export function requestsConfig(over: Partial<CatalogSourceConfig> = {}): CatalogSourceConfig {
  return {
    sourceId: 1,
    key: 'my_requests',
    label: 'Mis solicitudes',
    originType: 'sql_view',
    connection: 'kronos',
    object: 'dbo.vw_dashboard_my_requests',
    dateColumn: 'created_at',
    maxLookbackMonths: 24,
    maxFacts: 5000,
    maxRows: 200,
    summaryLabel: 'Solicitudes abiertas',
    overrideCode: true,
    version: 1,
    active: true,
    fields: [
      field({ key: 'id', columnName: 'request_id', label: 'N.º', dataType: 'number', filterable: false, groupable: false, sortOrder: 10 }),
      field({ key: 'subject', label: 'Asunto', filterable: false, groupable: false, sortOrder: 20 }),
      field({ key: 'process', label: 'Proceso', hierarchies: [{ key: 'process', level: 2 }, { key: 'sla', level: 2 }], sortOrder: 30 }),
      field({ key: 'company', label: 'Empresa', hierarchies: [{ key: 'process', level: 1 }], sortOrder: 40 }),
      field({ key: 'status', label: 'Estado', hierarchies: [{ key: 'process', level: 3 }], sortOrder: 50 }),
      field({ key: 'request', columnName: 'request_label', label: 'Solicitud', filterable: false, list: false, hierarchies: [{ key: 'process', level: 4 }, { key: 'sla', level: 3 }], sortOrder: 60 }),
      field({ key: 'requester', label: 'Solicitante', sensitivity: 'sensitive', list: false, sortOrder: 70 }),
      field({ key: 'internal_note', columnName: 'consecutive', label: 'Nota', sensitivity: 'blocked', sortOrder: 80 }),
      field({ key: 'created_at', label: 'Creada', dataType: 'date', filterable: false, groupable: false, format: 'date', sortOrder: 90 }),
      field({ key: 'age_days', label: 'Días', kind: 'measure', dataType: 'number', allowedAggs: ['avg', 'min', 'max', 'sum'], defaultAgg: 'avg', filterable: false, groupable: false, format: 'number', sortOrder: 100 }),
      field({ key: 'requests', columnName: 'request_id', label: 'Solicitudes', kind: 'measure', dataType: 'number', allowedAggs: ['count'], defaultAgg: 'count', filterable: false, groupable: false, list: false, format: 'count', sortOrder: 110 }),
      field({ key: 'sla_status', columnName: null, derivation: 'request_sla_status', label: 'ANS', list: false, hierarchies: [{ key: 'sla', level: 1 }], sortOrder: 120 }),
      field({ key: 'days_to_due', columnName: null, derivation: 'request_days_to_due', label: 'Días para vencer', kind: 'measure', dataType: 'number', allowedAggs: ['min', 'avg', 'max'], defaultAgg: 'min', filterable: false, groupable: false, list: false, format: 'number', sortOrder: 130 }),
    ],
    rules: [
      { id: 1, type: 'company', key: null, columnName: 'id_company', mapping: {} },
      { id: 2, type: 'fixed', key: null, columnName: 'is_open', mapping: { values: [1] } },
      { id: 3, type: 'user_column', key: 'requester', columnName: 'requester_id', mapping: {} },
      { id: 4, type: 'user_column', key: 'responsible', columnName: 'responsible_ids', mapping: { list: true } },
    ],
    ...over,
  };
}

export const VIEW_COLUMNS = [
  'request_id', 'subject', 'request_label', 'consecutive', 'id_company', 'company', 'status_req', 'status', 'is_open',
  'id_process_category', 'process', 'requester_id', 'requester', 'responsible', 'responsible_ids', 'current_task',
  'assignee', 'assignee_id', 'created_at', 'resolved_at', 'age_days', 'resolution_days', 'sla_value', 'sla_unit',
  'sla_warn_pct', 'sla_pauses',
];
