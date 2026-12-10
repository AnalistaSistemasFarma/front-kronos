/**
 * Use cases of the admin screen "Catálogo de datos" (dependencies injected: the API routes
 * pass the database ones, the tests pass fakes).
 *
 *   - Only administrators of the catalog (subprocess /process/data-catalog) get here.
 *   - Every change is validated against the REAL columns of the view before it is saved:
 *     a field, date column or row rule that does not exist is rejected, never stored.
 *   - A source can only be activated when its configuration has no errors.
 *   - Every change bumps the source version (cache stamp) and is written to the change log;
 *     the process that saved it also drops its installed sources at once.
 *   - "Ver como usuario X" runs the source as that person (their companies, departments,
 *     access rules and sensitive grants), at most 20 rows, and is logged.
 */
import { checkValueMapRow, VALUE_MAP_KINDS, VALUE_MAP_LIMITS, VALUE_MAPS, type ValueMapRow } from './value-maps';
import { z } from 'zod';
import { allowedSourceKeys } from '../my-dashboards/access-rules';
import type { AccessRule, CatalogEntry, SourceDataset, UserFacts, Viewer } from '../my-dashboards/types';
import { derivationOf, DERIVATIONS } from './derivations';
import { baseCatalogEntry, entriesForViewer } from './entry';
import { buildCatalogSource, type CatalogRuntimeDeps } from './source-factory';
import { checkSourceConfig } from './validate';
import {
  CATALOG_AGGREGATIONS,
  CATALOG_LIMITS,
  COLUMN_NAME_PATTERN,
  CONNECTION_KEY_PATTERN,
  FIELD_DATA_TYPES,
  FIELD_FORMATS,
  FIELD_KEY_PATTERN,
  FIELD_KINDS,
  FIELD_SENSITIVITIES,
  OBJECT_NAME_PATTERN,
  SAP_FAMILY_PATTERN,
  ROW_RULE_TYPES,
  SOURCE_KEY_PATTERN,
  type CatalogField,
  type CatalogRowRule,
  type CatalogSourceConfig,
} from './types';
import type { AccessRow, ChangeRow, NewSourceInput, SourcePatch, ViewColumn } from './db';

export class CatalogAdminError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface CatalogAdminDeps {
  canManage(email: string): Promise<boolean>;
  connections(): Array<{ key: string; label: string; available: boolean; readOnlyLogin: boolean }>;
  listViews(connection: string): Promise<string[]>;
  viewColumns(connection: string, object: string): Promise<ViewColumn[]>;
  loadConfigs(): Promise<CatalogSourceConfig[]>;
  /** data_source rows (catalog of "Mis tableros") and their access rules. */
  loadCatalog(): Promise<{ catalog: Map<string, CatalogEntry>; rules: AccessRule[] }>;
  codeSourceKeys(): string[];
  createSource(input: NewSourceInput, fields: ReadonlyArray<Omit<CatalogField, 'id'>>, by: string): Promise<number>;
  suggestFields(columns: readonly ViewColumn[]): Array<Omit<CatalogField, 'id'>>;
  updateSource(sourceId: number, key: string, before: unknown, patch: SourcePatch, by: string): Promise<void>;
  replaceFields(sourceId: number, key: string, before: unknown, fields: ReadonlyArray<Omit<CatalogField, 'id'>>, by: string): Promise<void>;
  replaceRules(sourceId: number, key: string, before: unknown, rules: ReadonlyArray<Omit<CatalogRowRule, 'id'>>, by: string): Promise<void>;
  listAccess(sourceId: number): Promise<AccessRow[]>;
  replaceAccess(sourceId: number, key: string, before: unknown, rows: readonly AccessRow[], by: string): Promise<void>;
  listChanges(key: string): Promise<ChangeRow[]>;
  logPreview(sourceId: number, key: string, by: string, detail: unknown): Promise<void>;
  /** Drops the installed catalog sources of this process (immediate effect). */
  invalidate(): void;
  /** Viewer + facts of a person, for the preview. */
  viewerByEmail(email: string): Promise<Viewer | null>;
  userFacts(viewer: Viewer): Promise<UserFacts>;
  runtime: CatalogRuntimeDeps;
  /** Value maps (./value-maps.ts). */
  listValueMap(mapKey: string): Promise<ValueMapRow[]>;
  saveValueMapRow(row: Omit<ValueMapRow, 'id'> & { id?: number }, by: string): Promise<number>;
  deleteValueMapRow(id: number, by: string): Promise<void>;
  /** Companies with an active Service Layer endpoint (for the company of a map row). */
  sapCompanies(): Promise<Array<{ id: number; name: string }>>;
}

export interface Admin {
  userId: string;
  email: string;
}

async function requireAdmin(deps: CatalogAdminDeps, admin: Admin): Promise<void> {
  if (!(await deps.canManage(admin.email))) throw new CatalogAdminError('No tiene permiso para administrar el catálogo de datos.', 403);
}

async function findConfig(deps: CatalogAdminDeps, sourceId: number): Promise<CatalogSourceConfig> {
  const config = (await deps.loadConfigs()).find((c) => c.sourceId === sourceId);
  if (!config) throw new CatalogAdminError('El origen no existe en el catálogo.', 404);
  return config;
}

async function columnsOf(deps: CatalogAdminDeps, config: Pick<CatalogSourceConfig, 'connection' | 'object'>): Promise<string[]> {
  try {
    return (await deps.viewColumns(config.connection, config.object)).map((c) => c.name);
  } catch {
    return [];
  }
}

function requireConnection(deps: CatalogAdminDeps, key: string): void {
  if (!CONNECTION_KEY_PATTERN.test(key) || !deps.connections().some((c) => c.key === key && c.available)) {
    throw new CatalogAdminError('Esa conexión no está permitida en este ambiente.', 400);
  }
}

// ---------------------------------------------------------------------------
// Input schemas (the browser sends these; identifiers are re-checked against sys.columns)
// ---------------------------------------------------------------------------

const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const newSourceSchema = z.object({
  key: z.string().trim().regex(SOURCE_KEY_PATTERN, 'clave: minúsculas, números y _'),
  label: text(120),
  description: optText(500),
  ownerArea: text(120),
  connection: z.string().trim().regex(CONNECTION_KEY_PATTERN),
  object: z.string().trim().refine((v) => OBJECT_NAME_PATTERN.test(v) || SAP_FAMILY_PATTERN.test(v), 'vista: esquema.vista (o familia de documentos SAP)'),
  dateColumn: z.string().trim().regex(COLUMN_NAME_PATTERN).nullish().transform((v) => v ?? null),
  maxRows: z.number().int().min(1).max(CATALOG_LIMITS.maxRows).default(200),
  maxLookbackMonths: z.number().int().min(1).max(CATALOG_LIMITS.maxLookbackMonths).default(24),
  maxFacts: z.number().int().min(1).max(CATALOG_LIMITS.maxFacts).default(5000),
  summaryLabel: optText(120),
});

export const settingsSchema = z
  .object({
    label: text(120).optional(),
    description: optText(500).optional(),
    ownerArea: text(120).optional(),
    dateColumn: z.string().trim().regex(COLUMN_NAME_PATTERN).nullable().optional(),
    maxRows: z.number().int().min(1).max(CATALOG_LIMITS.maxRows).optional(),
    maxLookbackMonths: z.number().int().min(1).max(CATALOG_LIMITS.maxLookbackMonths).optional(),
    maxFacts: z.number().int().min(1).max(CATALOG_LIMITS.maxFacts).optional(),
    summaryLabel: optText(120).optional(),
    overrideCode: z.boolean().optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const fieldSchema = z.object({
  columnName: z.string().trim().regex(COLUMN_NAME_PATTERN).nullish().transform((v) => v ?? null),
  derivation: z.string().trim().max(40).nullish().transform((v) => v ?? null),
  key: z.string().trim().regex(FIELD_KEY_PATTERN),
  label: text(80),
  kind: z.enum(FIELD_KINDS),
  dataType: z.enum(FIELD_DATA_TYPES),
  allowedAggs: z.array(z.enum(CATALOG_AGGREGATIONS)).max(5).default([]),
  defaultAgg: z.enum(CATALOG_AGGREGATIONS).nullish().transform((v) => v ?? null),
  sensitivity: z.enum(FIELD_SENSITIVITIES),
  filterable: z.boolean(),
  groupable: z.boolean(),
  list: z.boolean(),
  hierarchies: z.array(z.object({ key: z.string().regex(FIELD_KEY_PATTERN), level: z.number().int().min(1).max(6) })).max(4).default([]),
  format: z.enum(FIELD_FORMATS),
  sortOrder: z.number().int().min(0).max(10000).default(0),
});

export const ruleSchema = z.object({
  type: z.enum(ROW_RULE_TYPES),
  key: z.string().trim().regex(FIELD_KEY_PATTERN).nullish().transform((v) => v ?? null),
  columnName: z.string().trim().regex(COLUMN_NAME_PATTERN).nullish().transform((v) => v ?? null),
  mapping: z
    .object({
      companies: z.array(z.number().int().positive()).max(20).optional(),
      list: z.boolean().optional(),
      values: z.array(z.union([z.string().max(120), z.number()])).max(CATALOG_LIMITS.maxFixedValues).optional(),
    })
    .strict()
    .default({}),
});

export const accessSchema = z.object({
  companyId: z.number().int().positive().nullable(),
  departmentId: z.number().int().positive().nullable(),
  subprocessId: z.number().int().positive().nullable(),
  userRole: z.string().trim().max(40).nullable(),
  userId: z.string().trim().max(255).nullable(),
  canViewSensitive: z.boolean().default(false),
  note: z.string().trim().max(300).nullable().default(null),
});

function parse<S extends z.ZodTypeAny>(schema: S, value: unknown, what: string): z.output<S> {
  const r = schema.safeParse(value);
  if (!r.success) {
    const issue = r.error.issues[0];
    throw new CatalogAdminError(`${what} no es válido${issue ? ` (${issue.path.join('.') || what}: ${issue.message})` : ''}.`, 400);
  }
  return r.data;
}

// ---------------------------------------------------------------------------
// Use cases
// ---------------------------------------------------------------------------

export interface SourceSummary {
  id: number;
  key: string;
  label: string;
  active: boolean;
  connection: string;
  object: string;
  version: number;
  overrideCode: boolean;
  /** The key is also a code source: the catalog serves it only with overrideCode. */
  hasCodeSource: boolean;
  servedBy: 'catalog' | 'code' | 'none';
  errors: string[];
  warnings: string[];
}

export async function listSources(deps: CatalogAdminDeps, admin: Admin): Promise<{
  sources: SourceSummary[];
  codeOnly: Array<{ key: string; label: string }>;
  connections: ReturnType<CatalogAdminDeps['connections']>;
  derivations: Array<{ key: string; label: string; kind: string; inputs: readonly string[] }>;
}> {
  await requireAdmin(deps, admin);
  const [configs, { catalog }] = await Promise.all([deps.loadConfigs(), deps.loadCatalog()]);
  const code = new Set(deps.codeSourceKeys());
  const sources: SourceSummary[] = [];
  for (const c of configs) {
    const check = checkSourceConfig(c, await columnsOf(deps, c));
    const hasCode = code.has(c.key);
    const servedByCatalog = c.active && check.errors.length === 0 && (!hasCode || c.overrideCode);
    sources.push({
      id: c.sourceId,
      key: c.key,
      label: c.label,
      active: c.active,
      connection: c.connection,
      object: c.object,
      version: c.version,
      overrideCode: c.overrideCode,
      hasCodeSource: hasCode,
      servedBy: servedByCatalog ? 'catalog' : hasCode && c.active ? 'code' : 'none',
      errors: check.errors,
      warnings: check.warnings,
    });
  }
  const configured = new Set(configs.map((c) => c.key));
  return {
    sources,
    codeOnly: [...catalog.values()].filter((e) => code.has(e.key) && !configured.has(e.key)).map((e) => ({ key: e.key, label: e.label })),
    connections: deps.connections(),
    derivations: [...DERIVATIONS.values()].map((d) => ({ key: d.key, label: d.label, kind: d.kind, inputs: d.inputs })),
  };
}

export async function listConnectionViews(deps: CatalogAdminDeps, admin: Admin, connection: string): Promise<string[]> {
  await requireAdmin(deps, admin);
  requireConnection(deps, connection);
  return deps.listViews(connection);
}

export async function introspect(deps: CatalogAdminDeps, admin: Admin, connection: string, object: string): Promise<{ columns: ViewColumn[]; suggested: Array<Omit<CatalogField, 'id'>> }> {
  await requireAdmin(deps, admin);
  requireConnection(deps, connection);
  if (!OBJECT_NAME_PATTERN.test(object) && !SAP_FAMILY_PATTERN.test(object)) throw new CatalogAdminError('La vista debe escribirse como esquema.vista.', 400);
  const columns = await deps.viewColumns(connection, object);
  if (columns.length === 0) throw new CatalogAdminError('La vista no existe o la conexión no la puede leer.', 404);
  return { columns, suggested: deps.suggestFields(columns) };
}

export async function createCatalogSource(deps: CatalogAdminDeps, admin: Admin, raw: unknown): Promise<{ id: number }> {
  await requireAdmin(deps, admin);
  const input = parse(newSourceSchema, raw, 'El origen');
  requireConnection(deps, input.connection);
  const columns = await deps.viewColumns(input.connection, input.object);
  if (columns.length === 0) throw new CatalogAdminError('La vista no existe o la conexión no la puede leer.', 404);
  if (input.dateColumn && !columns.some((c) => c.name.toLowerCase() === input.dateColumn!.toLowerCase())) {
    throw new CatalogAdminError('La columna de fecha no existe en la vista.', 400);
  }
  const id = await deps.createSource(input, deps.suggestFields(columns), admin.userId);
  deps.invalidate();
  return { id };
}

export async function getSourceDetail(deps: CatalogAdminDeps, admin: Admin, sourceId: number) {
  await requireAdmin(deps, admin);
  const config = await findConfig(deps, sourceId);
  const [columns, access] = await Promise.all([deps.viewColumns(config.connection, config.object).catch(() => [] as ViewColumn[]), deps.listAccess(sourceId)]);
  const check = checkSourceConfig(config, columns.map((c) => c.name));
  return { config, columns, access, errors: check.errors, warnings: check.warnings, hasCodeSource: deps.codeSourceKeys().includes(config.key) };
}

export async function updateSettings(deps: CatalogAdminDeps, admin: Admin, sourceId: number, raw: unknown): Promise<void> {
  await requireAdmin(deps, admin);
  const config = await findConfig(deps, sourceId);
  const patch = parse(settingsSchema, raw, 'La configuración');
  const next: CatalogSourceConfig = {
    ...config,
    label: patch.label ?? config.label,
    dateColumn: patch.dateColumn !== undefined ? patch.dateColumn : config.dateColumn,
    maxRows: patch.maxRows ?? config.maxRows,
    maxLookbackMonths: patch.maxLookbackMonths ?? config.maxLookbackMonths,
    maxFacts: patch.maxFacts ?? config.maxFacts,
    overrideCode: patch.overrideCode ?? config.overrideCode,
    active: patch.active ?? config.active,
  };
  const check = checkSourceConfig(next, await columnsOf(deps, config));
  if (next.active && check.errors.length) throw new CatalogAdminError(`No se puede activar: ${check.errors.join('; ')}.`, 400);
  if (patch.dateColumn !== undefined && patch.dateColumn !== null && check.errors.some((e) => e.includes('fecha'))) {
    throw new CatalogAdminError('La columna de fecha no existe en la vista.', 400);
  }
  if (patch.overrideCode && !deps.codeSourceKeys().includes(config.key)) throw new CatalogAdminError('Este origen no tiene una versión en código que reemplazar.', 400);
  await deps.updateSource(sourceId, config.key, { label: config.label, active: config.active, overrideCode: config.overrideCode, dateColumn: config.dateColumn, maxRows: config.maxRows, maxLookbackMonths: config.maxLookbackMonths, maxFacts: config.maxFacts }, patch, admin.userId);
  deps.invalidate();
}

export async function saveFields(deps: CatalogAdminDeps, admin: Admin, sourceId: number, raw: unknown): Promise<void> {
  await requireAdmin(deps, admin);
  const config = await findConfig(deps, sourceId);
  const list = parse(z.array(fieldSchema).max(CATALOG_LIMITS.maxFields), raw, 'La lista de campos');
  const fields = list.map((f, i) => ({ ...f, id: -(i + 1) }));
  for (const f of fields) {
    if (f.derivation && !derivationOf(f.derivation)) throw new CatalogAdminError(`${f.key}: cálculo no aprobado.`, 400);
    if (f.derivation) f.columnName = null;
  }
  const check = checkSourceConfig({ ...config, fields }, await columnsOf(deps, config));
  if (check.warnings.length) throw new CatalogAdminError(`Revise los campos: ${check.warnings.join('; ')}.`, 400);
  if (config.active && check.errors.length) throw new CatalogAdminError(`Con estos campos el origen no sería válido: ${check.errors.join('; ')}.`, 400);
  await deps.replaceFields(sourceId, config.key, config.fields, fields.map(({ id: _id, ...rest }) => rest), admin.userId);
  deps.invalidate();
}

export async function saveRules(deps: CatalogAdminDeps, admin: Admin, sourceId: number, raw: unknown): Promise<void> {
  await requireAdmin(deps, admin);
  const config = await findConfig(deps, sourceId);
  const list = parse(z.array(ruleSchema).max(CATALOG_LIMITS.maxRules), raw, 'La lista de reglas');
  const rules = list.map((r, i) => ({ ...r, id: -(i + 1), columnName: r.type === 'all' ? null : r.columnName }));
  const check = checkSourceConfig({ ...config, rules }, await columnsOf(deps, config));
  const ruleErrors = check.errors.filter((e) => /regla|reglas/.test(e));
  if (ruleErrors.length) throw new CatalogAdminError(`Revise las reglas de filas: ${ruleErrors.join('; ')}.`, 400);
  await deps.replaceRules(sourceId, config.key, config.rules, rules.map(({ id: _id, ...rest }) => rest), admin.userId);
  deps.invalidate();
}

export async function saveAccess(deps: CatalogAdminDeps, admin: Admin, sourceId: number, raw: unknown): Promise<void> {
  await requireAdmin(deps, admin);
  const config = await findConfig(deps, sourceId);
  const rows = parse(z.array(accessSchema).max(50), raw, 'La lista de accesos');
  const before = await deps.listAccess(sourceId);
  await deps.replaceAccess(sourceId, config.key, before, rows, admin.userId);
  deps.invalidate();
}

export async function sourceHistory(deps: CatalogAdminDeps, admin: Admin, sourceId: number): Promise<ChangeRow[]> {
  await requireAdmin(deps, admin);
  const config = await findConfig(deps, sourceId);
  return deps.listChanges(config.key);
}

export interface PreviewResult {
  user: { email: string };
  allowed: boolean;
  sensitiveGranted: boolean;
  columns: Array<{ key: string; label: string; numeric?: boolean }>;
  rows: SourceDataset['rows'];
  total: number;
  truncated: boolean;
  notice: string | null;
}

/**
 * "Ver como usuario X": runs the SAVED configuration as that person (even if the source is
 * still inactive, so it can be tested before activating), 20 rows at most.
 */
export async function previewAsUser(deps: CatalogAdminDeps, admin: Admin, sourceId: number, raw: unknown): Promise<PreviewResult> {
  await requireAdmin(deps, admin);
  const input = parse(z.object({ email: z.string().trim().email().max(255), role: z.string().trim().max(32).default('any'), view: z.string().trim().max(40).default('list') }), raw, 'La vista previa');
  const config = await findConfig(deps, sourceId);
  const viewer = await deps.viewerByEmail(input.email);
  if (!viewer) throw new CatalogAdminError('La persona no existe o está inactiva.', 404);
  const columns = await columnsOf(deps, config);
  const check = checkSourceConfig(config, columns);
  const empty = { user: { email: viewer.email }, columns: [], rows: [], total: 0, truncated: false };
  if (check.errors.length) return { ...empty, allowed: false, sensitiveGranted: false, notice: `La configuración tiene errores: ${check.errors.join('; ')}.` };
  const [{ catalog, rules }, facts] = await Promise.all([deps.loadCatalog(), deps.userFacts(viewer)]);
  const entry = catalog.get(config.key);
  if (!entry) return { ...empty, allowed: false, sensitiveGranted: false, notice: 'El origen no está en el catálogo de Mis tableros.' };
  const built = buildCatalogSource(check.config, new Set(columns.map((c) => c.toLowerCase())), deps.runtime);
  // Same access rule as the dashboards, but evaluated on the entry even if inactive (to test before activating).
  const allowed = allowedSourceKeys([{ ...entry, active: true }], rules, facts).has(config.key);
  const base = baseCatalogEntry({ ...entry, active: true }, built);
  const viewerEntry = entriesForViewer(new Map([[config.key, base]]), new Map([[config.key, built]]), rules, facts).get(config.key)!;
  const sensitiveGranted = viewerEntry.allowedColumns.length > base.allowedColumns.length;
  await deps.logPreview(sourceId, config.key, admin.userId, { as: viewer.userId, allowed, view: input.view, role: input.role });
  if (!allowed) return { ...empty, allowed, sensitiveGranted, notice: 'Esta persona no cumple ninguna regla de acceso: en sus tableros verá "No tiene permiso".' };
  let dataset: SourceDataset;
  try {
    dataset = await built.definition.run(viewer, { view: input.view, role: input.role, limit: CATALOG_LIMITS.previewRows }, { ...viewerEntry, maxRows: CATALOG_LIMITS.previewRows }, undefined as never);
  } catch (error) {
    return { ...empty, allowed, sensitiveGranted, notice: error instanceof Error ? `No se pudo consultar: ${error.message.slice(0, 200)}` : 'No se pudo consultar.' };
  }
  return {
    user: { email: viewer.email },
    allowed,
    sensitiveGranted,
    columns: dataset.columns,
    rows: dataset.rows.slice(0, CATALOG_LIMITS.previewRows),
    total: dataset.summary.value,
    truncated: dataset.truncated,
    notice: null,
  };
}

// ---------------------------------------------------------------------------
// Value maps (e.g. cost_factor: item group or GL account prefix -> factor)
// ---------------------------------------------------------------------------

const valueMapRowSchema = z.object({
  id: z.number().int().positive().optional(),
  mapKey: z.string().trim().min(1).max(40),
  companyId: z.number().int().positive().nullable(),
  kind: z.enum(VALUE_MAP_KINDS),
  sourceValue: z.string().trim().min(1).max(VALUE_MAP_LIMITS.sourceChars),
  targetValue: z.string().trim().min(1).max(VALUE_MAP_LIMITS.targetChars),
});

export async function getValueMap(deps: CatalogAdminDeps, admin: Admin, mapKey: string) {
  await requireAdmin(deps, admin);
  const def = VALUE_MAPS.get(mapKey);
  if (!def) throw new CatalogAdminError('Ese mapa no existe.', 404);
  const [rows, companies] = await Promise.all([deps.listValueMap(mapKey), deps.sapCompanies().catch(() => [])]);
  return { map: { key: def.key, label: def.label, fallback: def.fallback, targets: def.targets }, rows, companies, kinds: VALUE_MAP_KINDS };
}

export async function saveValueMap(deps: CatalogAdminDeps, admin: Admin, raw: unknown): Promise<{ id: number }> {
  await requireAdmin(deps, admin);
  const parsed = valueMapRowSchema.safeParse(raw);
  if (!parsed.success) throw new CatalogAdminError('Datos del mapa inválidos.', 400);
  const error = checkValueMapRow(parsed.data);
  if (error) throw new CatalogAdminError(error, 400);
  const id = await deps.saveValueMapRow(parsed.data, admin.userId);
  deps.invalidate();
  return { id };
}

export async function removeValueMapRow(deps: CatalogAdminDeps, admin: Admin, id: number): Promise<void> {
  await requireAdmin(deps, admin);
  if (!Number.isInteger(id) || id <= 0) throw new CatalogAdminError('Fila inválida.', 400);
  await deps.deleteValueMapRow(id, admin.userId);
  deps.invalidate();
}
