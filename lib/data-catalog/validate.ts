/**
 * Validation of a catalog source configuration (pure). Used when an administrator saves and
 * again every time the catalog is loaded, against the real columns of the view (sys.columns):
 *
 *   - a FIELD whose column (or derivation input) does not exist is dropped (warning);
 *   - a missing date column or ROW RULE column disables the whole source (fail closed);
 *   - keys, labels, aggregations, formats and drill levels must be well formed.
 *
 * Identifiers that reach SQL come only from here: checked against a pattern AND against the
 * columns the database reports for the configured view. Never from the browser.
 */
import { derivationOf } from './derivations';
import { SAP_CONNECTION_KEY, SAP_FAMILIES } from './sap-documents';
import { SAP_VIEW_NAME_PATTERN, SAP_VIEWS_CONNECTION_KEY } from './sap-views';
import { NEXO_VIEW_NAME_PATTERN, NEXO_VIEWS_CONNECTION_KEY } from './nexo-views';
import {
  CATALOG_AGGREGATIONS,
  CATALOG_LIMITS,
  COLUMN_NAME_PATTERN,
  CONNECTION_KEY_PATTERN,
  FIELD_KEY_PATTERN,
  OBJECT_NAME_PATTERN,
  SAP_FAMILY_PATTERN,
  RESERVED_FIELD_KEYS,
  SOURCE_KEY_PATTERN,
  type CatalogField,
  type CatalogSourceConfig,
} from './types';

export interface ConfigCheck {
  /** Errors: the source cannot be used. */
  errors: string[];
  /** Warnings: the source is usable without the listed fields. */
  warnings: string[];
  /** The config with only the usable fields (same object shape). */
  config: CatalogSourceConfig;
}

function lowerSet(columns: Iterable<string>): Set<string> {
  return new Set([...columns].map((c) => c.toLowerCase()));
}

/** A plain column identifier that exists in the view. */
export function isKnownColumn(name: string | null | undefined, known: ReadonlySet<string>): name is string {
  return typeof name === 'string' && COLUMN_NAME_PATTERN.test(name) && known.has(name.toLowerCase());
}

function fieldProblem(f: CatalogField, known: ReadonlySet<string>): string | null {
  if (!FIELD_KEY_PATTERN.test(f.key)) return `clave inválida: ${f.key.slice(0, 40)}`;
  if ((RESERVED_FIELD_KEYS as readonly string[]).includes(f.key)) return `clave reservada: ${f.key}`;
  if (!f.label.trim()) return `${f.key}: falta el nombre visible`;
  if (f.derivation) {
    const d = derivationOf(f.derivation);
    if (!d) return `${f.key}: cálculo no aprobado (${f.derivation.slice(0, 40)})`;
    if (d.kind !== f.kind) return `${f.key}: el cálculo ${d.key} es de tipo ${d.kind === 'measure' ? 'medida' : 'dimensión'}`;
    const missing = d.inputs.filter((c) => !known.has(c.toLowerCase()));
    if (missing.length) return `${f.key}: a la vista le faltan las columnas del cálculo (${missing.join(', ')})`;
  } else if (!isKnownColumn(f.columnName, known)) {
    return `${f.key}: la columna ${String(f.columnName).slice(0, 60)} no existe en la vista`;
  }
  if (f.kind === 'measure') {
    if (f.allowedAggs.length === 0) return `${f.key}: una medida necesita al menos una agregación`;
    if (f.allowedAggs.some((a) => !(CATALOG_AGGREGATIONS as readonly string[]).includes(a))) return `${f.key}: agregación desconocida`;
    if (f.defaultAgg && !f.allowedAggs.includes(f.defaultAgg)) return `${f.key}: la agregación por defecto no está permitida`;
    if (f.dataType !== 'number' && f.allowedAggs.some((a) => a !== 'count')) return `${f.key}: solo las medidas numéricas suman o promedian`;
  }
  for (const h of f.hierarchies) {
    if (!FIELD_KEY_PATTERN.test(h.key) || !Number.isInteger(h.level) || h.level < 1 || h.level > 6) return `${f.key}: nivel de profundización inválido`;
  }
  return null;
}

/**
 * Checks a configuration against the columns of its view.
 * `knownColumns` = sys.columns of origin_object on origin_connection (empty when the view is missing).
 */
export function checkSourceConfig(config: CatalogSourceConfig, knownColumns: Iterable<string>): ConfigCheck {
  const known = lowerSet(knownColumns);
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!SOURCE_KEY_PATTERN.test(config.key)) errors.push('clave de origen inválida');
  if (config.originType === 'sql_view') {
    if (!CONNECTION_KEY_PATTERN.test(config.connection) || [SAP_CONNECTION_KEY, SAP_VIEWS_CONNECTION_KEY, NEXO_VIEWS_CONNECTION_KEY].includes(config.connection)) errors.push('conexión no permitida');
    if (!OBJECT_NAME_PATTERN.test(config.object)) errors.push('la vista debe ser esquema.vista');
  } else if (config.originType === 'sap_view') {
    if (config.connection !== SAP_VIEWS_CONNECTION_KEY) errors.push('las vistas de SAP se leen solo por el Service Layer (sap_sl_views)');
    if (!SAP_VIEW_NAME_PATTERN.test(config.object)) errors.push('nombre de vista SAP inválido');
    if (config.rules.some((r) => r.type !== 'all' && r.type !== 'company')) errors.push('en vistas SAP solo aplican las reglas de empresa o todas');
  } else if (config.originType === 'nexo_view') {
    if (config.connection !== NEXO_VIEWS_CONNECTION_KEY) errors.push('las vistas de Nexo GSS se leen solo por Nexo GSS (nexo_views)');
    if (!NEXO_VIEW_NAME_PATTERN.test(config.object)) errors.push('nombre de vista de Nexo GSS inválido (debe terminar en B1SLQuery)');
    if (config.rules.some((r) => r.type !== 'all' && r.type !== 'company')) errors.push('en vistas de Nexo GSS solo aplican las reglas de empresa o todas');  } else if (config.originType === 'sap_documents') {
    if (config.connection !== SAP_CONNECTION_KEY) errors.push('los documentos SAP se leen solo por Service Layer');
    if (!SAP_FAMILY_PATTERN.test(config.object) || !SAP_FAMILIES.has(config.object)) errors.push('familia de documentos SAP desconocida');
    // SAP rows carry no SynerLink user or department: only company rules (and "all") make sense.
    if (config.rules.some((r) => r.type !== 'all' && r.type !== 'company')) errors.push('en documentos SAP solo aplican las reglas de empresa o todas');
  } else {
    errors.push('tipo de origen no soportado');
  }
  if (known.size === 0) errors.push('la vista no existe o la conexión no la puede leer');
  if (config.dateColumn !== null && !isKnownColumn(config.dateColumn, known)) errors.push('la columna de fecha no existe en la vista');
  if (!Number.isInteger(config.maxLookbackMonths) || config.maxLookbackMonths < 1 || config.maxLookbackMonths > CATALOG_LIMITS.maxLookbackMonths) errors.push('meses hacia atrás fuera de rango');
  if (!Number.isInteger(config.maxFacts) || config.maxFacts < 1 || config.maxFacts > CATALOG_LIMITS.maxFacts) errors.push('tope de filas leídas fuera de rango');
  if (config.fields.length > CATALOG_LIMITS.maxFields) errors.push(`máximo ${CATALOG_LIMITS.maxFields} campos`);
  if (config.rules.length > CATALOG_LIMITS.maxRules) errors.push(`máximo ${CATALOG_LIMITS.maxRules} reglas de filas`);

  // Row rules: a broken rule must never widen access, so it disables the source.
  if (config.rules.length === 0) errors.push('sin reglas de filas nadie ve datos (agregue "todas" de forma explícita si aplica)');
  const ruleKeys = new Set<string>();
  for (const r of config.rules) {
    if (r.type === 'all') continue;
    if (!isKnownColumn(r.columnName, known)) errors.push(`regla ${r.type}: la columna ${String(r.columnName).slice(0, 60)} no existe en la vista`);
    if (r.type === 'user_column') {
      if (!r.key || !FIELD_KEY_PATTERN.test(r.key)) errors.push('cada regla de usuario necesita un nombre (por ejemplo, requester)');
      else if (ruleKeys.has(r.key) || r.key === 'any') errors.push(`nombre de regla repetido: ${r.key}`);
      else ruleKeys.add(r.key);
    }
    if (r.type === 'fixed') {
      const values = r.mapping.values ?? [];
      if (values.length === 0 || values.length > CATALOG_LIMITS.maxFixedValues) errors.push('la regla fija necesita entre 1 y 20 valores');
      if (values.some((v) => !(typeof v === 'number' && Number.isFinite(v)) && !(typeof v === 'string' && v.length <= 120))) errors.push('valores de la regla fija inválidos');
    }
    if (r.type === 'company' && r.mapping.companies && !r.mapping.companies.every((c) => Number.isInteger(c) && c > 0)) errors.push('empresas de la regla inválidas');
  }

  const fields: CatalogField[] = [];
  const keys = new Set<string>();
  for (const f of config.fields) {
    const problem = fieldProblem(f, known);
    if (problem) {
      warnings.push(problem);
      continue;
    }
    if (keys.has(f.key)) {
      warnings.push(`clave repetida: ${f.key}`);
      continue;
    }
    keys.add(f.key);
    fields.push(f);
  }
  if (!fields.some((f) => f.kind === 'measure' && f.sensitivity !== 'blocked')) errors.push('el origen necesita al menos una medida visible');
  return { errors, warnings, config: { ...config, fields } };
}
