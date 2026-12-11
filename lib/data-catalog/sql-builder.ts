/**
 * Parameterized SQL against ONE configured view (pure; tested for injection safety).
 *
 *   - Identifiers (view, columns) come only from the catalog and must also appear in the
 *     columns the database reports for that view (sys.columns): see quoteColumn/quoteObject.
 *     Nothing typed by a viewer or an agent is ever an identifier.
 *   - Values (viewer id, companies, departments, dates, fixed values) are always parameters.
 *   - Row rules are applied with the VIEWER identity:
 *       company      -> column IN (viewer companies [∩ mapping.companies])
 *       department   -> column IN (viewer departments)
 *       fixed        -> column IN (mapping.values)
 *       user_column  -> column = @viewer_id (or ;id; inside a ";"-separated list when mapping.list);
 *                       several user rules are OR-ed (requester OR responsible); the block param
 *                       `role` may pick one by its name
 *       all          -> no restriction (only when it is the only kind of rule)
 *     Company, department and fixed rules are AND-ed. No rule = no rows (fail closed).
 *   - Read only: SELECT with READ UNCOMMITTED, LOCK_TIMEOUT and TOP.
 */
import { CATALOG_LIMITS, COLUMN_NAME_PATTERN, OBJECT_NAME_PATTERN, type CatalogRowRule, type CatalogSourceConfig } from './types';

export interface CatalogSqlInput {
  name: string;
  type: 'nvarchar' | 'int' | 'date' | 'float';
  value: string | number;
}

export interface CatalogSqlQuery {
  text: string;
  inputs: CatalogSqlInput[];
}

/** Who reads: only ids from the server session (never from the page or the agent). */
export interface ViewerScope {
  userId: string;
  companyIds: number[];
  departmentIds: number[];
}

export class CatalogSqlError extends Error {}

const READ_PREAMBLE = 'SET NOCOUNT ON; SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; SET LOCK_TIMEOUT 3000;';
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** [column] only for a plain identifier that the view really has. */
export function quoteColumn(name: string | null | undefined, known: ReadonlySet<string>): string {
  if (typeof name !== 'string' || !COLUMN_NAME_PATTERN.test(name) || !known.has(name.toLowerCase())) {
    throw new CatalogSqlError(`column not in the view: ${String(name).slice(0, 60)}`);
  }
  return `[${name}]`;
}

/** [schema].[view] for a plain schema.view name. */
export function quoteObject(object: string): string {
  if (!OBJECT_NAME_PATTERN.test(object)) throw new CatalogSqlError('invalid view name');
  const [schema, view] = object.split('.');
  return `[${schema}].[${view}]`;
}

function ints(values: readonly number[]): number[] {
  return [...new Set(values.filter((v) => Number.isInteger(v) && v > 0))].slice(0, CATALOG_LIMITS.maxCompaniesPerViewer);
}

interface Built {
  sql: string;
  inputs: CatalogSqlInput[];
}

/** WHERE conditions of the row rules for one viewer. `role` = 'any' or the name of a user rule. */
export function rowRuleConditions(rules: readonly CatalogRowRule[], known: ReadonlySet<string>, scope: ViewerScope, role: string = 'any'): Built {
  if (!scope.userId) throw new CatalogSqlError('viewer without id');
  const inputs: CatalogSqlInput[] = [{ name: 'viewer_id', type: 'nvarchar', value: scope.userId }];
  const and: string[] = [];
  const userRules = rules.filter((r) => r.type === 'user_column');
  rules.forEach((r, i) => {
    if (r.type === 'company') {
      const mine = ints(scope.companyIds);
      const allowed = r.mapping.companies?.length ? mine.filter((c) => r.mapping.companies!.includes(c)) : mine;
      if (allowed.length === 0) {
        and.push('1 = 0');
        return;
      }
      and.push(`${quoteColumn(r.columnName, known)} IN (${allowed.map((_, j) => `@r${i}_c${j}`).join(', ')})`);
      allowed.forEach((c, j) => inputs.push({ name: `r${i}_c${j}`, type: 'int', value: c }));
    } else if (r.type === 'department') {
      const mine = ints(scope.departmentIds);
      if (mine.length === 0) {
        and.push('1 = 0');
        return;
      }
      and.push(`${quoteColumn(r.columnName, known)} IN (${mine.map((_, j) => `@r${i}_d${j}`).join(', ')})`);
      mine.forEach((d, j) => inputs.push({ name: `r${i}_d${j}`, type: 'int', value: d }));
    } else if (r.type === 'fixed') {
      const values = (r.mapping.values ?? []).slice(0, CATALOG_LIMITS.maxFixedValues);
      if (values.length === 0) {
        and.push('1 = 0');
        return;
      }
      and.push(`${quoteColumn(r.columnName, known)} IN (${values.map((_, j) => `@r${i}_f${j}`).join(', ')})`);
      values.forEach((v, j) =>
        inputs.push(typeof v === 'number' ? { name: `r${i}_f${j}`, type: Number.isInteger(v) ? 'int' : 'float', value: v } : { name: `r${i}_f${j}`, type: 'nvarchar', value: String(v) })
      );
    }
  });
  if (userRules.length > 0) {
    const picked = role === 'any' ? userRules : userRules.filter((r) => r.key === role);
    if (picked.length === 0) throw new CatalogSqlError(`unknown role: ${String(role).slice(0, 32)}`);
    const or = picked.map((r) =>
      r.mapping.list
        ? `CHARINDEX(N';' + @viewer_id + N';', ${quoteColumn(r.columnName, known)}) > 0`
        : `${quoteColumn(r.columnName, known)} = @viewer_id`
    );
    and.push(or.length === 1 ? or[0] : `(${or.join(' OR ')})`);
  } else if (role !== 'any') {
    throw new CatalogSqlError('this source has no user rules');
  }
  const hasRestriction = rules.some((r) => r.type !== 'all');
  if (!hasRestriction && !rules.some((r) => r.type === 'all')) and.push('1 = 0'); // no rule = no rows
  return { sql: and.length ? and.join('\n      AND ') : '1 = 1', inputs };
}

export interface FactsQueryRequest {
  /** Columns to read (fields + derivation inputs + date), already filtered by sensitivity. */
  columns: readonly string[];
  window: { from: string; to: string } | null;
  role?: string;
  /** Rows to read at most (TOP n+1 to detect truncation). */
  cap: number;
}

/** SELECT TOP (cap+1) <columns> FROM <view> WHERE <window> AND <row rules> ORDER BY <date> DESC. */
export function buildFactsQuery(config: CatalogSourceConfig, knownColumns: ReadonlySet<string>, scope: ViewerScope, req: FactsQueryRequest): CatalogSqlQuery {
  const known = new Set([...knownColumns].map((c) => c.toLowerCase()));
  const seen = new Set<string>();
  const select: string[] = [];
  for (const c of req.columns) {
    const k = c.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    select.push(quoteColumn(c, known));
  }
  if (select.length === 0) throw new CatalogSqlError('no columns to read');
  const rules = rowRuleConditions(config.rules, known, scope, req.role ?? 'any');
  const where: string[] = [];
  const inputs = [...rules.inputs];
  let order = '';
  if (config.dateColumn) {
    const dateCol = quoteColumn(config.dateColumn, known);
    order = ` ORDER BY ${dateCol} DESC`;
    if (req.window) {
      if (!DATE.test(req.window.from) || !DATE.test(req.window.to) || req.window.from > req.window.to) throw new CatalogSqlError('invalid window');
      where.push(`${dateCol} >= @from_date AND ${dateCol} < DATEADD(day, 1, @to_date)`);
      inputs.push({ name: 'from_date', type: 'date', value: req.window.from }, { name: 'to_date', type: 'date', value: req.window.to });
    }
  }
  where.push(rules.sql);
  const cap = Math.max(1, Math.min(Math.floor(req.cap), CATALOG_LIMITS.maxFacts));
  return {
    text: `${READ_PREAMBLE}
    SELECT TOP (${cap + 1}) ${select.join(', ')}
    FROM ${quoteObject(config.object)}
    WHERE ${where.join('\n      AND ')}${order};`,
    inputs,
  };
}

/** Columns of a view, for the admin introspection and the load-time check (parameterized). */
export function buildColumnsQuery(object: string): CatalogSqlQuery {
  if (!OBJECT_NAME_PATTERN.test(object)) throw new CatalogSqlError('invalid view name');
  const [schema, view] = object.split('.');
  return {
    text: `${READ_PREAMBLE}
    SELECT c.name AS column_name, t.name AS type_name, c.is_nullable
    FROM sys.columns c
    INNER JOIN sys.types t ON t.user_type_id = c.user_type_id
    INNER JOIN sys.objects o ON o.object_id = c.object_id
    INNER JOIN sys.schemas s ON s.schema_id = o.schema_id
    WHERE s.name = @schema_name AND o.name = @object_name AND o.type IN ('V', 'U')
    ORDER BY c.column_id;`,
    inputs: [
      { name: 'schema_name', type: 'nvarchar', value: schema },
      { name: 'object_name', type: 'nvarchar', value: view },
    ],
  };
}

/** Views a connection exposes (admin picker). Only views: tables are not offered. */
export function buildViewsQuery(): CatalogSqlQuery {
  return {
    text: `${READ_PREAMBLE}
    SELECT TOP (500) s.name + '.' + v.name AS object_name
    FROM sys.views v INNER JOIN sys.schemas s ON s.schema_id = v.schema_id
    WHERE v.is_ms_shipped = 0
    ORDER BY s.name, v.name;`,
    inputs: [],
  };
}

/** SQL type name -> catalog data type (introspection suggestion). */
export function suggestDataType(typeName: string): 'text' | 'number' | 'date' | 'bool' {
  const t = typeName.toLowerCase();
  if (['int', 'bigint', 'smallint', 'tinyint', 'decimal', 'numeric', 'float', 'real', 'money', 'smallmoney'].includes(t)) return 'number';
  if (['date', 'datetime', 'datetime2', 'smalldatetime', 'datetimeoffset'].includes(t)) return 'date';
  if (t === 'bit') return 'bool';
  return 'text';
}
