/**
 * Keeps the catalog sources of this process in sync with the database (server only).
 *
 * Called by loadCatalog() of "Mis tableros" on every request: one cheap stamp query
 * (COUNT + SUM(version) + last change id). When the stamp changes (any admin change, in any
 * process or color of the blue/green deploy) the sources are rebuilt; otherwise the installed
 * ones are reused. The real view columns (sys.columns) are re-read on rebuild and at least
 * every 5 minutes, so a view changed by a DBA is noticed without a catalog change.
 *
 * Without the catalog tables (a database where the script did not run) it installs nothing:
 * code sources keep working.
 */
import 'server-only';
import { checkSourceConfig } from './validate';
import { buildCatalogSource, type BuiltCatalogSource } from './source-factory';
import { catalogStamp, installCatalogSources, installedCatalogSource } from './registry-layer';
import { departmentsOf, loadCatalogConfigs, loadValueMaps, readCatalogStamp, viewColumns } from './db';
import type { ValueMapRow } from './value-maps';
import { execOnConnection } from './connections';
import { companySapGetAll, sapCompanies, sapSourcesEnabled } from '../my-dashboards/db';
import { familyColumnNames } from './sap-documents';
import { readCycleSnapshot } from './purchase-cycle-store';
import { nexoReadEnabled, readNexoView } from '../nexo-gss/read';
import type { CatalogRuntimeDeps } from './source-factory';

/** Value maps of the catalog (cost_factor…), reloaded with the catalog (its edits change the stamp). */
let valueMaps = new Map<string, ValueMapRow[]>();

/** Runtime of the catalog sources: SQL connections + read-only Service Layer. */
export function catalogRuntime(): CatalogRuntimeDeps {
  return {
    exec: execOnConnection,
    departmentsOf,
    sap: { enabled: sapSourcesEnabled(), companies: sapCompanies, getAll: companySapGetAll, valueMap: (key) => valueMaps.get(key) ?? [] },
    nexo: { enabled: nexoReadEnabled(), companies: sapCompanies, readView: readNexoView },
    cycle: { read: readCycleSnapshot },
  };
}

const COLUMNS_TTL_MS = 5 * 60_000;
let lastBuild = 0;
let pending: Promise<void> | null = null;
let warnedMissing = false;
/** Without the catalog tables, look again only every 5 minutes (no failing query per request). */
let missingUntil = 0;

export interface CatalogProblems {
  key: string;
  errors: string[];
  warnings: string[];
}

let problems: CatalogProblems[] = [];

export function lastCatalogProblems(): CatalogProblems[] {
  return problems;
}

async function rebuild(stamp: string): Promise<void> {
  const configs = await loadCatalogConfigs();
  valueMaps = await loadValueMaps();
  const built = new Map<string, BuiltCatalogSource>();
  const found: CatalogProblems[] = [];
  const columnsCache = new Map<string, string[]>();
  for (const config of configs) {
    const cacheKey = `${config.connection}|${config.object}`;
    let columns = columnsCache.get(cacheKey);
    if (!columns) {
      try {
        columns = config.originType === 'sap_documents' ? familyColumnNames(config.object) : (await viewColumns(config.connection, config.object)).map((c) => c.name);
      } catch (error) {
        console.error(`[data-catalog] cannot read the columns of ${config.key}:`, error instanceof Error ? error.message : error);
        columns = [];
      }
      columnsCache.set(cacheKey, columns);
    }
    const check = checkSourceConfig(config, columns);
    if (check.errors.length || check.warnings.length) found.push({ key: config.key, errors: check.errors, warnings: check.warnings });
    if (check.errors.length) continue; // fail closed: an invalid source is not served
    built.set(
      config.key,
      buildCatalogSource(check.config, new Set(columns.map((c) => c.toLowerCase())), catalogRuntime())
    );
  }
  problems = found;
  installCatalogSources(stamp, built);
  lastBuild = Date.now();
}

/** Brings the installed catalog sources up to date (never throws). */
export async function refreshCatalogSources(): Promise<void> {
  if (pending) return pending;
  if (Date.now() < missingUntil) return;
  pending = (async () => {
    try {
      const stamp = await readCatalogStamp();
      if (stamp === catalogStamp() && Date.now() - lastBuild < COLUMNS_TTL_MS) return;
      await rebuild(stamp);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/Invalid object name 'dbo\.data_catalog/i.test(message)) {
        if (!warnedMissing) console.warn('[data-catalog] catalog tables not found: only code sources are served.');
        warnedMissing = true;
        missingUntil = Date.now() + COLUMNS_TTL_MS;
        installCatalogSources(null, new Map());
      } else {
        console.error('[data-catalog] refresh failed:', message);
      }
    } finally {
      pending = null;
    }
  })();
  return pending;
}

export { installedCatalogSource };
