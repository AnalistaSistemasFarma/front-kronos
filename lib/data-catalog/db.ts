/**
 * Database access of the data catalog (server only). Tables from
 * prisma/manual/2026-12-10-data-catalog-*.sql. Every write runs in one transaction with
 * LOCK_TIMEOUT, bumps data_catalog_source.version (cache stamp) and writes
 * data_catalog_change_log (who, what, before/after).
 */
import 'server-only';
import type { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';
import { describeConnection, execOnConnection, listConnections } from './connections';
import { buildColumnsQuery, buildViewsQuery, suggestDataType } from './sql-builder';
import { isSensitiveColumn } from '../my-dashboards/columns';
import { formatHierarchies, parseHierarchies, parseMapping } from './db-format';
import { familyColumns, SAP_CONNECTION_KEY, SAP_DOCUMENT_COLUMNS, SAP_FAMILIES } from './sap-documents';
import type { ValueMapRow } from './value-maps';
import { parseViewMetadata, SAP_VIEW_EXTRA_COLUMNS, SAP_VIEW_NAME_PATTERN, SAP_VIEWS_CONNECTION_KEY, type SapViewColumn } from './sap-views';
import { companySapGetAll, companySapGetText, sapCompanies, sapSourcesEnabled } from '../my-dashboards/db';
import { NEXO_VIEWS_CONNECTION_KEY } from './nexo-views';
import { listNexoPublishedViews, nexoViewColumns } from '../nexo-gss/read';
import {
  CATALOG_AGGREGATIONS,
  type CatalogAggregation,
  type CatalogField,
  type CatalogRowRule,
  type CatalogSourceConfig,
  type FieldFormat,
} from './types';

/** Menu subprocess that gives access to the admin screen "Catálogo de datos". */
export const DATA_CATALOG_URL = '/process/data-catalog';

function splitAggs(value: string | null): CatalogAggregation[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is CatalogAggregation => (CATALOG_AGGREGATIONS as readonly string[]).includes(s));
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

interface SourceRow {
  id_data_source: number;
  source_key: string;
  label: string;
  max_rows: number;
  active: boolean;
  origin_type: string;
  origin_connection: string;
  origin_object: string;
  date_column: string | null;
  max_lookback_months: number;
  max_facts: number;
  summary_label: string | null;
  override_code: boolean;
  version: number;
}

interface FieldRow {
  id_field: number;
  id_data_source: number;
  column_name: string | null;
  derivation: string | null;
  field_key: string;
  label: string;
  kind: string;
  data_type: string;
  allowed_aggs: string | null;
  default_agg: string | null;
  sensitivity: string;
  is_filterable: boolean;
  is_groupable: boolean;
  is_list: boolean;
  hierarchies: string | null;
  format: string;
  sort_order: number;
}

interface RuleRow {
  id_rule: number;
  id_data_source: number;
  rule_type: string;
  rule_key: string | null;
  column_name: string | null;
  mapping: string | null;
}

function toField(r: FieldRow): CatalogField {
  return {
    id: r.id_field,
    columnName: r.column_name,
    derivation: r.derivation,
    key: r.field_key,
    label: r.label,
    kind: r.kind === 'measure' ? 'measure' : 'dimension',
    dataType: (['text', 'number', 'date', 'bool'].includes(r.data_type) ? r.data_type : 'text') as CatalogField['dataType'],
    allowedAggs: splitAggs(r.allowed_aggs),
    defaultAgg: splitAggs(r.default_agg)[0] ?? null,
    sensitivity: r.sensitivity === 'blocked' ? 'blocked' : r.sensitivity === 'sensitive' ? 'sensitive' : 'normal',
    filterable: Boolean(r.is_filterable),
    groupable: Boolean(r.is_groupable),
    list: Boolean(r.is_list),
    hierarchies: parseHierarchies(r.hierarchies),
    format: r.format as FieldFormat,
    sortOrder: r.sort_order,
  };
}

function toRule(r: RuleRow): CatalogRowRule {
  return {
    id: r.id_rule,
    type: r.rule_type as CatalogRowRule['type'],
    key: r.rule_key,
    columnName: r.column_name,
    mapping: parseMapping(r.mapping),
  };
}

/** Cheap change stamp: any admin change bumps a version and writes the change log. */
export async function readCatalogStamp(): Promise<string> {
  const rows = await prisma.$queryRaw<Array<{ n: number; v: number | null; c: bigint | number | null }>>`
    SELECT COUNT(*) AS n, SUM(CAST(version AS BIGINT)) AS v,
           (SELECT MAX(id_change) FROM dbo.data_catalog_change_log WITH (NOLOCK)) AS c
      FROM dbo.data_catalog_source WITH (NOLOCK)`;
  const r = rows[0];
  return `${r?.n ?? 0}:${r?.v ?? 0}:${r?.c ?? 0}`;
}

/** Every catalog source with its fields and row rules. */
export async function loadCatalogConfigs(): Promise<CatalogSourceConfig[]> {
  const [sources, fields, rules] = await Promise.all([
    prisma.$queryRaw<SourceRow[]>`
      SELECT ds.id_data_source, ds.source_key, ds.label, ds.max_rows, ds.active,
             cs.origin_type, cs.origin_connection, cs.origin_object, cs.date_column, cs.max_lookback_months,
             cs.max_facts, cs.summary_label, cs.override_code, cs.version
        FROM dbo.data_catalog_source cs WITH (NOLOCK)
        INNER JOIN dbo.data_source ds WITH (NOLOCK) ON ds.id_data_source = cs.id_data_source`,
    prisma.$queryRaw<FieldRow[]>`SELECT * FROM dbo.data_catalog_field WITH (NOLOCK) ORDER BY id_data_source, sort_order, id_field`,
    prisma.$queryRaw<RuleRow[]>`SELECT id_rule, id_data_source, rule_type, rule_key, column_name, mapping FROM dbo.data_catalog_row_rule WITH (NOLOCK) ORDER BY id_rule`,
  ]);
  return sources.map((s) => ({
    sourceId: s.id_data_source,
    key: s.source_key,
    label: s.label,
    originType:
      s.origin_type === 'sap_documents'
        ? ('sap_documents' as const)
        : s.origin_type === 'sap_view'
          ? ('sap_view' as const)
          : s.origin_type === 'nexo_view'
            ? ('nexo_view' as const)
            : ('sql_view' as const),
    connection: s.origin_connection,
    object: s.origin_object,
    dateColumn: s.date_column,
    maxLookbackMonths: s.max_lookback_months,
    maxFacts: s.max_facts,
    maxRows: s.max_rows,
    summaryLabel: s.summary_label,
    overrideCode: Boolean(s.override_code),
    version: s.version,
    active: Boolean(s.active),
    fields: fields.filter((f) => f.id_data_source === s.id_data_source).map(toField),
    rules: rules.filter((r) => r.id_data_source === s.id_data_source).map(toRule),
  }));
}

export interface ViewColumn {
  name: string;
  typeName: string;
  nullable: boolean;
}

/** sys.columns of a view on an allowlisted connection (empty when it does not exist). */
export async function viewColumns(connection: string, object: string): Promise<ViewColumn[]> {
  if (connection === SAP_VIEWS_CONNECTION_KEY) return sapViewColumns(object);
  if (connection === NEXO_VIEWS_CONNECTION_KEY) {
    const cols = await nexoViewColumns(object);
    if (cols.length === 0) return [];
    return [...SAP_VIEW_EXTRA_COLUMNS, ...cols].map((c) => ({ name: c.name, typeName: c.typeName, nullable: true }));
  }
  if (connection === SAP_CONNECTION_KEY) {
    const family = SAP_FAMILIES.get(object);
    return family ? familyColumns(family).map((c) => ({ name: c.name, typeName: c.typeName, nullable: true })) : [];
  }
  const rows = await execOnConnection(connection, buildColumnsQuery(object));
  return rows.map((r) => ({ name: String(r.column_name), typeName: String(r.type_name), nullable: Boolean(r.is_nullable) }));
}

export async function listViews(connection: string): Promise<string[]> {
  if (connection === SAP_CONNECTION_KEY) return [...SAP_FAMILIES.keys()];
  if (connection === SAP_VIEWS_CONNECTION_KEY) return (await sapViewsCatalog()).names;
  if (connection === NEXO_VIEWS_CONNECTION_KEY) return (await listNexoPublishedViews()).map((v) => v.name);
  const rows = await execOnConnection(connection, buildViewsQuery());
  return rows.map((r) => String(r.object_name));
}

export async function departmentsOf(userId: string): Promise<number[]> {
  const rows = await prisma.departmentUser.findMany({ where: { id_user: userId }, select: { id_department: true } });
  return rows.map((r) => r.id_department);
}

export { describeConnection, listConnections };

// ---------------------------------------------------------------------------
// Admin permission
// ---------------------------------------------------------------------------

/** Admin of the catalog: has the subprocess /process/data-catalog in some company. */
export async function canManageCatalog(email: string | null | undefined): Promise<boolean> {
  if (!email) return false;
  try {
    const rows = await prisma.$queryRaw<Array<{ marker: number | null }>>`
      SELECT TOP 1 suc.id_subprocess_user_company AS marker
        FROM [user] u
        INNER JOIN company_user cu ON cu.id_user = u.id
        INNER JOIN subprocess_user_company suc ON suc.id_company_user = cu.id_company_user
        INNER JOIN subprocess s ON s.id_subprocess = suc.id_subprocess
       WHERE LOWER(LTRIM(RTRIM(u.email))) = LOWER(LTRIM(RTRIM(${email})))
         AND (u.isActive IS NULL OR u.isActive = 1)
         AND LOWER(LTRIM(RTRIM(ISNULL(s.subprocess_url, '')))) = ${DATA_CATALOG_URL}`;
    return Boolean(rows[0]?.marker);
  } catch (error) {
    console.error('[data-catalog] admin check failed:', error instanceof Error ? error.message : error);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Writes (admin)
// ---------------------------------------------------------------------------

type Tx = Prisma.TransactionClient;

async function logChange(tx: Tx, sourceId: number | null, sourceKey: string, entity: string, action: string, by: string, detail: unknown): Promise<void> {
  const text = JSON.stringify(detail ?? null).slice(0, 4000);
  await tx.$executeRaw`
    INSERT INTO dbo.data_catalog_change_log (id_data_source, source_key, entity, action, changed_by, detail)
    VALUES (${sourceId}, ${sourceKey}, ${entity}, ${action}, ${by}, ${text})`;
}

async function bumpVersion(tx: Tx, sourceId: number, by: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE dbo.data_catalog_source SET version = version + 1, updated_by = ${by}, updated_at = SYSUTCDATETIME()
     WHERE id_data_source = ${sourceId}`;
}

function inTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCK_TIMEOUT 5000;');
    return fn(tx);
  });
}

export interface NewSourceInput {
  key: string;
  label: string;
  description: string | null;
  ownerArea: string;
  connection: string;
  object: string;
  dateColumn: string | null;
  maxRows: number;
  maxLookbackMonths: number;
  maxFacts: number;
  summaryLabel: string | null;
}

/** Suggested fields of a new source from its columns (the admin reviews them before activating). */
/**
 * Column names suggested as SENSITIVE when a source is registered (the admin may change it):
 * prices, unit costs, margins and payment amounts (Nicolás Rivera, 2026-12-10). SAP views use
 * Spanish column names, so both languages are matched. Names that look like costs or margins
 * are already blocked by the code floor (lib/my-dashboards/columns.ts).
 */
const SENSITIVE_BY_DEFAULT = /(price|precio|unit_?cost|costo|margin|margen|payment|pago|paid|pagado)/i;

export function suggestFields(columns: readonly ViewColumn[]): Array<Omit<CatalogField, 'id'>> {
  return columns.slice(0, 60).map((c, i) => {
    const dataType = suggestDataType(c.typeName);
    const key = c.name.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^[^a-z]+/, '').slice(0, 32) || `field_${i + 1}`;
    const blocked = isSensitiveColumn(c.name);
    const sensitive = SAP_DOCUMENT_COLUMNS.some((s) => s.name === c.name && s.sensitive) || SENSITIVE_BY_DEFAULT.test(c.name);
    const measure = dataType === 'number' && !/(^id$|_id$|^id_|code|year|month)/i.test(c.name);
    return {
      columnName: c.name,
      derivation: null,
      key,
      label: c.name.replace(/_/g, ' ').replace(/^\w/, (m) => m.toUpperCase()),
      kind: measure ? 'measure' : 'dimension',
      dataType,
      allowedAggs: measure ? ['sum', 'avg', 'min', 'max', 'count'] : [],
      defaultAgg: measure ? 'sum' : null,
      sensitivity: blocked ? 'blocked' : sensitive ? 'sensitive' : 'normal',
      filterable: !measure && dataType === 'text',
      groupable: !measure && dataType !== 'bool',
      list: i < 8,
      hierarchies: [],
      format: measure ? 'number' : dataType === 'date' ? 'date' : 'text',
      sortOrder: (i + 1) * 10,
    };
  });
}

/** Origin type stored for a connection key (the connection decides how the view is read). */
function originTypeOf(connection: string): 'sap_documents' | 'sap_view' | 'nexo_view' | 'sql_view' {
  if (connection === SAP_CONNECTION_KEY) return 'sap_documents';
  if (connection === SAP_VIEWS_CONNECTION_KEY) return 'sap_view';
  if (connection === NEXO_VIEWS_CONNECTION_KEY) return 'nexo_view';
  return 'sql_view';
}

/** Creates an INACTIVE source with suggested fields and no row rules (nobody sees data yet). */
export async function createSource(input: NewSourceInput, fields: ReadonlyArray<Omit<CatalogField, 'id'>>, by: string): Promise<number> {
  return inTx(async (tx) => {
    const exists = await tx.$queryRaw<Array<{ n: number }>>`SELECT COUNT(*) AS n FROM dbo.data_source WHERE source_key = ${input.key}`;
    if (Number(exists[0]?.n ?? 0) > 0) throw new CatalogConflictError('Ya existe un origen con esa clave.');
    const created = await tx.$queryRaw<Array<{ id: number }>>`
      INSERT INTO dbo.data_source (source_key, label, description, owner_area, company_scope, id_company, allowed_columns, excluded_columns, row_filter, max_rows, active)
      OUTPUT INSERTED.id_data_source AS id
      VALUES (${input.key}, ${input.label}, ${input.description}, ${input.ownerArea}, N'viewer', NULL, N'', NULL, N'catalog', ${input.maxRows}, 0)`;
    const id = created[0].id;
    await tx.$executeRaw`
      INSERT INTO dbo.data_catalog_source (id_data_source, origin_type, origin_connection, origin_object, date_column, max_lookback_months, max_facts, summary_label, override_code, version, updated_by)
      VALUES (${id}, ${originTypeOf(input.connection)}, ${input.connection}, ${input.object}, ${input.dateColumn}, ${input.maxLookbackMonths}, ${input.maxFacts}, ${input.summaryLabel}, 0, 1, ${by})`;
    await insertFields(tx, id, fields);
    await logChange(tx, id, input.key, 'source', 'create', by, { ...input, fields: fields.length });
    return id;
  });
}

async function insertFields(tx: Tx, sourceId: number, fields: ReadonlyArray<Omit<CatalogField, 'id'>>): Promise<void> {
  for (const f of fields) {
    await tx.$executeRaw`
      INSERT INTO dbo.data_catalog_field (id_data_source, column_name, derivation, field_key, label, kind, data_type, allowed_aggs, default_agg,
        sensitivity, is_filterable, is_groupable, is_list, hierarchies, format, sort_order)
      VALUES (${sourceId}, ${f.columnName}, ${f.derivation}, ${f.key}, ${f.label}, ${f.kind}, ${f.dataType},
        ${f.allowedAggs.length ? f.allowedAggs.join(',') : null}, ${f.defaultAgg}, ${f.sensitivity}, ${f.filterable}, ${f.groupable}, ${f.list},
        ${formatHierarchies(f.hierarchies)}, ${f.format}, ${f.sortOrder})`;
  }
}

export class CatalogConflictError extends Error {}

export interface SourcePatch {
  label?: string;
  description?: string | null;
  ownerArea?: string;
  dateColumn?: string | null;
  maxRows?: number;
  maxLookbackMonths?: number;
  maxFacts?: number;
  summaryLabel?: string | null;
  overrideCode?: boolean;
  active?: boolean;
}

export async function updateSource(sourceId: number, sourceKey: string, before: unknown, patch: SourcePatch, by: string): Promise<void> {
  await inTx(async (tx) => {
    // One statement per changed setting: every value is a typed parameter.
    if (patch.label !== undefined) await tx.$executeRaw`UPDATE dbo.data_source SET label = ${patch.label}, updated_at = SYSUTCDATETIME() WHERE id_data_source = ${sourceId}`;
    if (patch.description !== undefined) await tx.$executeRaw`UPDATE dbo.data_source SET description = ${patch.description}, updated_at = SYSUTCDATETIME() WHERE id_data_source = ${sourceId}`;
    if (patch.ownerArea !== undefined) await tx.$executeRaw`UPDATE dbo.data_source SET owner_area = ${patch.ownerArea}, updated_at = SYSUTCDATETIME() WHERE id_data_source = ${sourceId}`;
    if (patch.maxRows !== undefined) await tx.$executeRaw`UPDATE dbo.data_source SET max_rows = ${patch.maxRows}, updated_at = SYSUTCDATETIME() WHERE id_data_source = ${sourceId}`;
    if (patch.active !== undefined) await tx.$executeRaw`UPDATE dbo.data_source SET active = ${patch.active}, updated_at = SYSUTCDATETIME() WHERE id_data_source = ${sourceId}`;
    if (patch.dateColumn !== undefined) await tx.$executeRaw`UPDATE dbo.data_catalog_source SET date_column = ${patch.dateColumn} WHERE id_data_source = ${sourceId}`;
    if (patch.maxLookbackMonths !== undefined) await tx.$executeRaw`UPDATE dbo.data_catalog_source SET max_lookback_months = ${patch.maxLookbackMonths} WHERE id_data_source = ${sourceId}`;
    if (patch.maxFacts !== undefined) await tx.$executeRaw`UPDATE dbo.data_catalog_source SET max_facts = ${patch.maxFacts} WHERE id_data_source = ${sourceId}`;
    if (patch.summaryLabel !== undefined) await tx.$executeRaw`UPDATE dbo.data_catalog_source SET summary_label = ${patch.summaryLabel} WHERE id_data_source = ${sourceId}`;
    if (patch.overrideCode !== undefined) await tx.$executeRaw`UPDATE dbo.data_catalog_source SET override_code = ${patch.overrideCode} WHERE id_data_source = ${sourceId}`;
    await bumpVersion(tx, sourceId, by);
    await logChange(tx, sourceId, sourceKey, 'source', 'update', by, { before, after: patch });
  });
}

export async function replaceFields(sourceId: number, sourceKey: string, before: unknown, fields: ReadonlyArray<Omit<CatalogField, 'id'>>, by: string): Promise<void> {
  await inTx(async (tx) => {
    await tx.$executeRaw`DELETE FROM dbo.data_catalog_field WHERE id_data_source = ${sourceId}`;
    await insertFields(tx, sourceId, fields);
    await bumpVersion(tx, sourceId, by);
    await logChange(tx, sourceId, sourceKey, 'field', 'update', by, { before, after: fields });
  });
}

export async function replaceRules(sourceId: number, sourceKey: string, before: unknown, rules: ReadonlyArray<Omit<CatalogRowRule, 'id'>>, by: string): Promise<void> {
  await inTx(async (tx) => {
    await tx.$executeRaw`DELETE FROM dbo.data_catalog_row_rule WHERE id_data_source = ${sourceId}`;
    for (const r of rules) {
      const mapping = Object.keys(r.mapping).length ? JSON.stringify(r.mapping) : null;
      await tx.$executeRaw`
        INSERT INTO dbo.data_catalog_row_rule (id_data_source, rule_type, rule_key, column_name, mapping, created_by)
        VALUES (${sourceId}, ${r.type}, ${r.key}, ${r.columnName}, ${mapping}, ${by})`;
    }
    await bumpVersion(tx, sourceId, by);
    await logChange(tx, sourceId, sourceKey, 'row_rule', 'update', by, { before, after: rules });
  });
}

export interface AccessRow {
  companyId: number | null;
  departmentId: number | null;
  subprocessId: number | null;
  userRole: string | null;
  userId: string | null;
  canViewSensitive: boolean;
  note: string | null;
}

export async function listAccess(sourceId: number): Promise<AccessRow[]> {
  const rows = await prisma.$queryRaw<Array<{ id_company: number | null; id_department: number | null; id_subprocess: number | null; user_role: string | null; id_user: string | null; can_view_sensitive: boolean | null; note: string | null }>>`
    SELECT id_company, id_department, id_subprocess, user_role, id_user, can_view_sensitive, note
      FROM dbo.data_source_access WITH (NOLOCK) WHERE id_data_source = ${sourceId} ORDER BY id_data_source_access`;
  return rows.map((r) => ({
    companyId: r.id_company,
    departmentId: r.id_department,
    subprocessId: r.id_subprocess,
    userRole: r.user_role,
    userId: r.id_user,
    canViewSensitive: Boolean(r.can_view_sensitive),
    note: r.note,
  }));
}

export async function replaceAccess(sourceId: number, sourceKey: string, before: unknown, rows: readonly AccessRow[], by: string): Promise<void> {
  await inTx(async (tx) => {
    await tx.$executeRaw`DELETE FROM dbo.data_source_access WHERE id_data_source = ${sourceId}`;
    for (const r of rows) {
      await tx.$executeRaw`
        INSERT INTO dbo.data_source_access (id_data_source, id_company, id_department, id_subprocess, user_role, id_user, note, created_by, can_view_sensitive)
        VALUES (${sourceId}, ${r.companyId}, ${r.departmentId}, ${r.subprocessId}, ${r.userRole}, ${r.userId}, ${r.note}, ${by}, ${r.canViewSensitive})`;
    }
    await bumpVersion(tx, sourceId, by);
    await logChange(tx, sourceId, sourceKey, 'access', 'update', by, { before, after: rows });
  });
}

export async function logPreview(sourceId: number, sourceKey: string, by: string, detail: unknown): Promise<void> {
  try {
    await prisma.$executeRaw`
      INSERT INTO dbo.data_catalog_change_log (id_data_source, source_key, entity, action, changed_by, detail)
      VALUES (${sourceId}, ${sourceKey}, N'preview', N'run', ${by}, ${JSON.stringify(detail).slice(0, 4000)})`;
  } catch (error) {
    console.error('[data-catalog] preview log failed:', error instanceof Error ? error.message : error);
  }
}

export interface ChangeRow {
  id: number;
  entity: string;
  action: string;
  changedBy: string;
  changedByName: string | null;
  detail: string | null;
  createdAt: string;
}

export async function listChanges(sourceKey: string): Promise<ChangeRow[]> {
  const rows = await prisma.$queryRaw<Array<{ id_change: bigint | number; entity: string; action: string; changed_by: string; name: string | null; detail: string | null; created_at: Date }>>`
    SELECT TOP 100 l.id_change, l.entity, l.action, l.changed_by, u.name, l.detail, l.created_at
      FROM dbo.data_catalog_change_log l WITH (NOLOCK)
      LEFT JOIN [user] u WITH (NOLOCK) ON u.id = l.changed_by
     WHERE l.source_key = ${sourceKey}
     ORDER BY l.id_change DESC`;
  return rows.map((r) => ({
    id: Number(r.id_change),
    entity: r.entity,
    action: r.action,
    changedBy: r.changed_by,
    changedByName: r.name,
    detail: r.detail,
    createdAt: r.created_at.toISOString(),
  }));
}

/** People search for the access editor and the preview ("Ver como usuario X"). */
export async function findUsers(term: string): Promise<Array<{ id: string; email: string; name: string | null }>> {
  const q = `%${term.trim().replace(/[[%_]/g, '')}%`;
  return prisma.$queryRaw<Array<{ id: string; email: string; name: string | null }>>`
    SELECT TOP 15 id, email, name FROM [user] WITH (NOLOCK)
     WHERE (isActive IS NULL OR isActive = 1) AND (email LIKE ${q} OR name LIKE ${q})
     ORDER BY name`;
}

/** Companies, departments and subprocesses for the access editor (ids + names). */
export async function accessOptions(): Promise<{
  companies: Array<{ id: number; name: string }>;
  departments: Array<{ id: number; name: string }>;
  subprocesses: Array<{ id: number; name: string }>;
}> {
  const [companies, departments, subprocesses] = await Promise.all([
    prisma.$queryRaw<Array<{ id: number; name: string }>>`SELECT id_company AS id, LTRIM(RTRIM(company)) AS name FROM company WITH (NOLOCK) ORDER BY company`,
    prisma.$queryRaw<Array<{ id: number; name: string }>>`SELECT id_department AS id, LTRIM(RTRIM(department)) AS name FROM department WITH (NOLOCK) ORDER BY department`,
    prisma.$queryRaw<Array<{ id: number; name: string }>>`SELECT id_subprocess AS id, LTRIM(RTRIM(subprocess)) AS name FROM subprocess WITH (NOLOCK) ORDER BY subprocess`,
  ]);
  return { companies, departments, subprocesses };
}

// ---------------------------------------------------------------------------
// Value maps (./value-maps.ts): e.g. cost_factor, item group / GL account -> factor
// ---------------------------------------------------------------------------

interface ValueMapDbRow {
  id_map: number;
  map_key: string;
  id_company: number | null;
  source_kind: string;
  source_value: string;
  target_value: string;
}

const toValueMapRow = (r: ValueMapDbRow): ValueMapRow => ({
  id: Number(r.id_map),
  mapKey: r.map_key,
  companyId: r.id_company === null ? null : Number(r.id_company),
  kind: r.source_kind as ValueMapRow['kind'],
  sourceValue: r.source_value,
  targetValue: r.target_value,
});

/** Every row of every value map (read at each catalog rebuild). Empty when the table is missing. */
export async function loadValueMaps(): Promise<Map<string, ValueMapRow[]>> {
  const out = new Map<string, ValueMapRow[]>();
  try {
    const rows = await prisma.$queryRaw<ValueMapDbRow[]>`
      SELECT TOP (10000) id_map, map_key, id_company, source_kind, source_value, target_value
        FROM dbo.data_catalog_value_map WITH (NOLOCK) ORDER BY map_key, id_map`;
    for (const r of rows) {
      const row = toValueMapRow(r);
      out.set(row.mapKey, [...(out.get(row.mapKey) ?? []), row]);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/Invalid object name 'dbo\.data_catalog_value_map/i.test(message)) throw error;
  }
  return out;
}

export async function listValueMap(mapKey: string): Promise<ValueMapRow[]> {
  return (await loadValueMaps()).get(mapKey) ?? [];
}

/** Inserts or updates one row (by id) and logs the change; the catalog stamp changes, so every process reloads. */
export async function saveValueMapRow(row: Omit<ValueMapRow, 'id'> & { id?: number }, by: string): Promise<number> {
  return prisma.$transaction(async (tx) => {
    let id = row.id ?? 0;
    let before: unknown = null;
    if (id) {
      const prev = await tx.$queryRaw<ValueMapDbRow[]>`SELECT id_map, map_key, id_company, source_kind, source_value, target_value FROM dbo.data_catalog_value_map WITH (UPDLOCK) WHERE id_map = ${id}`;
      if (!prev[0]) throw new CatalogConflictError('La fila del mapa ya no existe.');
      before = toValueMapRow(prev[0]);
      await tx.$executeRaw`
        UPDATE dbo.data_catalog_value_map
           SET id_company = ${row.companyId}, source_kind = ${row.kind}, source_value = ${row.sourceValue.trim()}, target_value = ${row.targetValue.trim()},
               updated_by = ${by}, updated_at = SYSUTCDATETIME()
         WHERE id_map = ${id}`;
    } else {
      const created = await tx.$queryRaw<Array<{ id_map: number }>>`
        INSERT INTO dbo.data_catalog_value_map (map_key, id_company, source_kind, source_value, target_value, updated_by)
        OUTPUT INSERTED.id_map
        VALUES (${row.mapKey}, ${row.companyId}, ${row.kind}, ${row.sourceValue.trim()}, ${row.targetValue.trim()}, ${by})`;
      id = Number(created[0]?.id_map);
    }
    await logChange(tx, null, row.mapKey, 'value_map', before ? 'update' : 'create', by, { before, after: { ...row, id } });
    return id;
  });
}

export async function deleteValueMapRow(id: number, by: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const prev = await tx.$queryRaw<ValueMapDbRow[]>`SELECT id_map, map_key, id_company, source_kind, source_value, target_value FROM dbo.data_catalog_value_map WITH (UPDLOCK) WHERE id_map = ${id}`;
    if (!prev[0]) return;
    await tx.$executeRaw`DELETE FROM dbo.data_catalog_value_map WHERE id_map = ${id}`;
    await logChange(tx, null, prev[0].map_key, 'value_map', 'delete', by, { before: toValueMapRow(prev[0]) });
  });
}

// ---------------------------------------------------------------------------
// SAP views exposed to the Service Layer (./sap-views.ts), read only
// ---------------------------------------------------------------------------

let viewsCache: { at: number; value: { names: string[]; columns: Map<string, SapViewColumn[]> } } | null = null;

/** Views of every company with Service Layer (SQLViews) and their columns ($metadata), cached 10 minutes. */
export async function sapViewsCatalog(): Promise<{ names: string[]; columns: Map<string, SapViewColumn[]> }> {
  if (viewsCache && Date.now() - viewsCache.at < 10 * 60_000) return viewsCache.value;
  const columns = new Map<string, SapViewColumn[]>();
  if (sapSourcesEnabled()) {
    for (const company of await sapCompanies()) {
      try {
        const listed = await companySapGetAll<{ Name?: string }>(company.id, 'SQLViews?$select=Name', 1000);
        const missing = listed.map((v) => String(v.Name ?? '')).filter((n) => SAP_VIEW_NAME_PATTERN.test(n) && !columns.has(n));
        if (missing.length === 0) continue;
        const meta = parseViewMetadata(await companySapGetText(company.id, 'view.svc/$metadata'));
        for (const n of missing) {
          const cols = meta.get(n) ?? [...meta.entries()].find(([k]) => k.toLowerCase() === n.toLowerCase())?.[1];
          if (cols) columns.set(n, cols);
        }
      } catch (error) {
        console.warn(`[data-catalog] SAP views of company ${company.id}:`, error instanceof Error ? error.message.slice(0, 200) : error);
      }
    }
  }
  const value = { names: [...columns.keys()].sort((a, b) => a.localeCompare(b)), columns };
  viewsCache = { at: Date.now(), value };
  return value;
}

async function sapViewColumns(view: string): Promise<ViewColumn[]> {
  const cols = (await sapViewsCatalog()).columns.get(view);
  if (!cols) return [];
  return [...SAP_VIEW_EXTRA_COLUMNS, ...cols].map((c) => ({ name: c.name, typeName: c.typeName, nullable: true }));
}
