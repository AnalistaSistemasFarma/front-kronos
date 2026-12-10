/**
 * Shared types of "Mis tableros" (pure: no database, no React).
 */

/** The person who OPENS a page (or the owner, when a page is saved). Never the agent, never the author. */
export interface Viewer {
  userId: string;
  email: string;
  role: string | null;
  /** Companies where the viewer has a company_user row. */
  companyIds: number[];
}

/** One row of data_source (catalog of approved sources). */
export interface CatalogEntry {
  id: number;
  key: string;
  label: string;
  description: string | null;
  ownerArea: string;
  /** 'viewer' = the viewer's companies; 'fixed' = only companyId. */
  companyScope: 'viewer' | 'fixed';
  companyId: number | null;
  allowedColumns: string[];
  excludedColumns: string[];
  rowFilter: string;
  maxRows: number;
  active: boolean;
}

/** One row of data_source_access. Every non-null criterion must match. */
export interface AccessRule {
  sourceId: number;
  companyId: number | null;
  departmentId: number | null;
  subprocessId: number | null;
  userRole: string | null;
  userId: string | null;
  /** Catalog sources: this row also grants the fields marked 'sensitive' (data_catalog_field). */
  canViewSensitive?: boolean;
}

/** What the database knows about a user, to evaluate AccessRule rows. */
export interface UserFacts {
  userId: string;
  role: string | null;
  companyIds: number[];
  departmentIds: number[];
  /** subprocess_user_company rows, with the company of their company_user. */
  subprocesses: Array<{ companyId: number; subprocessId: number }>;
}

export type CellValue = string | number | null;

export interface DatasetColumn {
  key: string;
  label: string;
  numeric?: boolean;
}

/** What a source resolver returns (before column projection). */
export interface SourceDataset {
  columns: DatasetColumn[];
  rows: Array<Record<string, CellValue>>;
  /** Total for SourceStat: row count or summed amount. */
  summary: { label: string; value: number; format?: 'count' | 'money' };
  /** true when more rows existed than were returned. */
  truncated: boolean;
  /** Company the data belongs to, for the audit log (fixed-company sources). */
  companyId?: number | null;
}

/** Error that must reach the viewer as "no access" (HTTP 403). */
export class SourceAccessError extends Error {
  readonly status = 403;
}

/** Error with a safe message for the viewer (HTTP 4xx/5xx), e.g. bad params or SAP unavailable. */
export class SourceUserError extends Error {
  constructor(message: string, readonly status: number = 400) {
    super(message);
  }
}
