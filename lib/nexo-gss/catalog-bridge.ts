/**
 * Bridges published Nexo report views to the data catalog and the personal dashboards.
 * When a report view is published and SynerLink people are assigned, ensure a
 * catalog source (origin nexo_view) exists so those people can pick it as a
 * data origin in their dashboards (and the agent can draw blocks from it).
 */
import 'server-only';
import {
  createSource,
  listAccess,
  replaceAccess,
  replaceFields,
  replaceRules,
  suggestFields,
  updateSource,
  type AccessRow,
  type ViewColumn,
} from '../data-catalog/db';
import { NEXO_VIEWS_CONNECTION_KEY } from '../data-catalog/nexo-views';
import { invalidateCatalogSources } from '../data-catalog/registry-layer';
import { SAP_VIEW_EXTRA_COLUMNS } from '../data-catalog/sap-views';
import type { CatalogField, CatalogRowRule } from '../data-catalog/types';
import { SOURCE_KEY_PATTERN } from '../data-catalog/types';
import { prisma } from '../prisma';
import { listReportViewPeople, type ReportViewItem } from './db';

const CATALOG_ACCESS_NOTE = 'report-view-person';

function slugSourceKey(viewName: string): string {
  const base = viewName
    .replace(/B1SLQuery$/i, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 48);
  const key = `nexo_${base || 'view'}`;
  return SOURCE_KEY_PATTERN.test(key) ? key : `nexo_view_${Date.now().toString(36)}`;
}

function humanLabel(viewName: string): string {
  const base = viewName.replace(/B1SLQuery$/i, '').replace(/_/g, ' ').trim();
  return base || viewName;
}

function fieldKey(columnName: string, index: number): string {
  const raw = columnName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 32);
  return raw || `field_${index + 1}`;
}

function columnsForView(fields: readonly string[]): ViewColumn[] {
  const extras = SAP_VIEW_EXTRA_COLUMNS.map((c) => ({ name: c.name, typeName: c.typeName, nullable: true }));
  const own = fields.map((name) => {
    const looksNumber = /^(solicitado|entregado|cantidad|total|valor|monto|qty|quantity|amount)$/i.test(
      name.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    );
    return { name, typeName: looksNumber ? 'decimal' : 'nvarchar', nullable: true };
  });
  return [...extras, ...own];
}

function fieldsForView(fields: readonly string[]): Array<Omit<CatalogField, 'id'>> {
  const suggested = suggestFields(columnsForView(fields));
  return suggested.map((f, i) => ({
    ...f,
    key: fieldKey(f.columnName ?? `f${i}`, i),
    label: f.columnName === 'CompanyId' ? 'Empresa (id)' : f.columnName === 'CompanyName' ? 'Empresa' : f.label,
  }));
}

async function findCatalogSourceByObject(viewName: string): Promise<{ id: number; key: string; active: boolean } | null> {
  const rows = await prisma.$queryRaw<Array<{ id_data_source: number; source_key: string; active: boolean }>>`
    SELECT ds.id_data_source, ds.source_key, ds.active
      FROM dbo.data_catalog_source cs WITH (NOLOCK)
      INNER JOIN dbo.data_source ds WITH (NOLOCK) ON ds.id_data_source = cs.id_data_source
     WHERE cs.origin_type = N'nexo_view' AND cs.origin_object = ${viewName}`;
  const row = rows[0];
  return row ? { id: Number(row.id_data_source), key: row.source_key, active: Boolean(row.active) } : null;
}

/**
 * Ensures the report view is an active catalog source (nexo_view) with company row rule,
 * fields from the published list, and data_source_access rows for assigned SynerLink people.
 * Safe to call repeatedly. Returns the catalog source key, or null when catalog tables are missing.
 */
export async function ensureReportViewCatalogSource(
  view: Pick<ReportViewItem, 'id' | 'name' | 'fields' | 'active'>,
  actor: string
): Promise<{ sourceKey: string; sourceId: number } | null> {
  try {
    const existing = await findCatalogSourceByObject(view.name);
    const fields = fieldsForView(view.fields);
    const companyRule: Omit<CatalogRowRule, 'id'> = {
      type: 'company',
      key: null,
      columnName: 'CompanyId',
      mapping: {},
    };

    let sourceId: number;
    let sourceKey: string;

    if (!existing) {
      sourceKey = slugSourceKey(view.name);
      // Avoid key clash with an unrelated source.
      const clash = await prisma.$queryRaw<Array<{ n: number }>>`
        SELECT COUNT(*) AS n FROM dbo.data_source WHERE source_key = ${sourceKey}`;
      if (Number(clash[0]?.n ?? 0) > 0) sourceKey = `${sourceKey}_${view.id}`;

      sourceId = await createSource(
        {
          key: sourceKey,
          label: humanLabel(view.name),
          description: `Vista publicada en Vistas y reportes: ${view.name}`,
          ownerArea: 'Nexo GSS',
          connection: NEXO_VIEWS_CONNECTION_KEY,
          object: view.name,
          dateColumn: null,
          maxRows: 200,
          maxLookbackMonths: 24,
          maxFacts: 5000,
          summaryLabel: null,
        },
        fields,
        actor
      );
      await replaceRules(sourceId, sourceKey, [], [companyRule], actor);
      await updateSource(sourceId, sourceKey, null, { active: view.active }, actor);
    } else {
      sourceId = existing.id;
      sourceKey = existing.key;
      await replaceFields(sourceId, sourceKey, null, fields, actor);
      await replaceRules(sourceId, sourceKey, null, [companyRule], actor);
      if (existing.active !== view.active) {
        await updateSource(sourceId, sourceKey, null, { active: view.active }, actor);
      } else if (!existing.active && view.active) {
        await updateSource(sourceId, sourceKey, null, { active: true }, actor);
      }
    }

    const people = (await listReportViewPeople()).filter((p) => p.viewId === view.id);
    const before = await listAccess(sourceId);
    const kept = before.filter((r) => r.note !== CATALOG_ACCESS_NOTE);
    const personRows: AccessRow[] = people.map((p) => ({
      companyId: null,
      departmentId: null,
      subprocessId: null,
      userRole: null,
      userId: p.userId,
      canViewSensitive: false,
      note: CATALOG_ACCESS_NOTE,
    }));
    await replaceAccess(sourceId, sourceKey, before, [...kept, ...personRows], actor);

    invalidateCatalogSources();
    return { sourceKey, sourceId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error ?? '');
    if (/data_catalog|data_source/i.test(message) && /invalid object name|no es válido|nombre de objeto/i.test(message)) {
      console.warn('[nexo-gss] catalog bridge skipped: catalog tables missing');
      return null;
    }
    console.error('[nexo-gss] catalog bridge failed:', message);
    return null;
  }
}
