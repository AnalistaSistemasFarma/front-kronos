/**
 * Types of the configurable data catalog ("Catálogo de datos", 2026-12-10, Nicolás Rivera,
 * SynerLink testing conv 6 msgs 1769–1772). Pure: no database, no React.
 *
 * A catalog source is an approved SQL VIEW on an allowlisted read-only connection, described
 * by rows of data_catalog_source / data_catalog_field / data_catalog_row_rule. The app turns
 * it into a SourceDefinition of "Mis tableros" (./source-factory.ts) without code changes.
 */

export const FIELD_KINDS = ['dimension', 'measure'] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

export const FIELD_DATA_TYPES = ['text', 'number', 'date', 'bool'] as const;
export type FieldDataType = (typeof FIELD_DATA_TYPES)[number];

export const FIELD_SENSITIVITIES = ['normal', 'sensitive', 'blocked'] as const;
export type FieldSensitivity = (typeof FIELD_SENSITIVITIES)[number];

export const FIELD_FORMATS = ['money', 'number', 'percent', 'date', 'text', 'count'] as const;
export type FieldFormat = (typeof FIELD_FORMATS)[number];

export const CATALOG_AGGREGATIONS = ['sum', 'avg', 'count', 'min', 'max', 'median'] as const;
export type CatalogAggregation = (typeof CATALOG_AGGREGATIONS)[number];

export const ROW_RULE_TYPES = ['all', 'company', 'user_column', 'department', 'fixed'] as const;
export type RowRuleType = (typeof ROW_RULE_TYPES)[number];

/** One row of data_catalog_field. */
export interface CatalogField {
  id: number;
  /** Column of the view; null when the field is a derivation. */
  columnName: string | null;
  /** Approved code calculation (./derivations.ts), e.g. request_sla_status. */
  derivation: string | null;
  key: string;
  label: string;
  kind: FieldKind;
  dataType: FieldDataType;
  allowedAggs: CatalogAggregation[];
  defaultAgg: CatalogAggregation | null;
  sensitivity: FieldSensitivity;
  filterable: boolean;
  groupable: boolean;
  /** Shown in the detail list (view "list"). */
  list: boolean;
  /** Drill levels: hierarchy key -> 1-based level. */
  hierarchies: Array<{ key: string; level: number }>;
  format: FieldFormat;
  sortOrder: number;
}

/** One row of data_catalog_row_rule. */
export interface CatalogRowRule {
  id: number;
  type: RowRuleType;
  /** Name of a user_column rule; the block param `role` may pick it (e.g. "requester"). */
  key: string | null;
  columnName: string | null;
  /** JSON options: company {companies:[ids]}, user_column {list:true}, fixed {values:[...]} */
  mapping: RowRuleMapping;
}

export interface RowRuleMapping {
  companies?: number[];
  list?: boolean;
  values?: Array<string | number>;
}

/** data_source + data_catalog_source + fields + rules of one catalog source. */
export interface CatalogSourceConfig {
  sourceId: number;
  key: string;
  label: string;
  /** sql_view: a view on an allowlisted SQL connection; sap_documents: a SAP document family read by Service Layer. */
  originType: 'sql_view' | 'sap_documents' | 'sap_view' | 'nexo_view';
  connection: string;
  /** schema.view (sql_view) or the family key (sap_documents, e.g. purchases). */
  object: string;
  dateColumn: string | null;
  maxLookbackMonths: number;
  maxFacts: number;
  maxRows: number;
  summaryLabel: string | null;
  /** When the key is also a code source, the catalog wins only if this is true. */
  overrideCode: boolean;
  version: number;
  active: boolean;
  fields: CatalogField[];
  rules: CatalogRowRule[];
}

/** Keys the factory adds from the date column (never configurable). */
export const RESERVED_FIELD_KEYS = ['month', 'week', 'date', 'year', 'month_of_year', 'group', 'count', 'doc'] as const;
export const FIELD_KEY_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
export const SOURCE_KEY_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
/** SQL identifier of a view column (validated again against sys.columns before use). */
/** View column names (SAP/Nexo often use accents: Descripción, Almacén…). */
export const COLUMN_NAME_PATTERN = /^[\p{L}_][\p{L}\p{N}_]{0,127}$/u;
/** schema.view, both parts plain identifiers. */
export const OBJECT_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,127}\.[A-Za-z_][A-Za-z0-9_]{0,127}$/;
export const CONNECTION_KEY_PATTERN = /^(kronos|sap_sl|sap_sl_views|nexo_views|sap_views_[a-z0-9_]{2,30})$/;
/** Family key of a sap_documents origin (lib/data-catalog/sap-documents.ts). */
export const SAP_FAMILY_PATTERN = /^[a-z][a-z_]{1,30}$/;

export const CATALOG_LIMITS = {
  maxFields: 60,
  maxRules: 12,
  maxLookbackMonths: 36,
  /** Facts read per query: 100.000 fits 2 years of PO lines of the 7 companies (≈ 43.000 in PRUEBAS). */
  maxFacts: 100000,
  maxRows: 500,
  previewRows: 20,
  maxCompaniesPerViewer: 50,
  maxFixedValues: 20,
} as const;
