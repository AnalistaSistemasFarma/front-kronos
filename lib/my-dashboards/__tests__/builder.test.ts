import { describe, expect, it } from 'vitest';
import { blockProblem, buildPageSpec, builderSourceOf, pageFilterOptions, type BuilderBlock, type BuilderSource } from '../builder';
import { parsePageDefinition } from '../definition';
import { checkSourceParams } from '../sources/registry';
import { OLP_SALES_MODEL } from '../sources/olp-sales-model';
import type { CatalogEntry } from '../types';

function entry(allowedColumns: string[]): CatalogEntry {
  return {
    id: 2, key: 'olp_sales_summary', label: 'Ventas OLP (resumen)', description: null, ownerArea: 'Comercial OLP', companyScope: 'viewer', companyId: null,
    allowedColumns, excludedColumns: [], rowFilter: 'company', maxRows: 200, active: true,
  };
}

const ALL = ['company', 'zone', 'department', 'city', 'salesperson', 'customer', 'invoice', 'product', 'month', 'date', 'net_sales', 'invoices', 'units'];
const olp = builderSourceOf(entry(ALL), OLP_SALES_MODEL);
const list: BuilderSource = { key: 'my_requests_plain', label: 'Sin modelo', description: null, ownerArea: 'TI', model: null };

describe('visual builder of Mis tableros', () => {
  it('offers only the fields this viewer may see', () => {
    const narrow = builderSourceOf(entry(['zone', 'net_sales', 'date']), OLP_SALES_MODEL);
    expect(narrow.model?.dimensions.map((d) => d.key)).toEqual(['zone', 'date']);
    expect(narrow.model?.measures.map((m) => m.key)).toEqual(['net_sales']);
    expect(narrow.model?.dateDimension).toBe('date');
  });

  it('explains what is missing in each block', () => {
    const chart: BuilderBlock = { id: 'a', kind: 'chart', source: 'olp_sales_summary', title: '' };
    expect(blockProblem(chart, [olp])).toMatch(/qué medir/);
    expect(blockProblem({ ...chart, measure: 'net_sales' }, [olp])).toMatch(/agrupar/);
    expect(blockProblem({ ...chart, measure: 'net_sales', groupBy: 'zone' }, [olp])).toBeNull();
    expect(blockProblem({ ...chart, measure: 'invoices', agg: 'sum', groupBy: 'zone' }, [olp])).toMatch(/no aplica/);
    expect(blockProblem({ id: 'p', kind: 'pivot', source: 'olp_sales_summary', title: '', measure: 'net_sales', rows: 'zone', columns: 'zone' }, [olp])).toMatch(/distintas/);
    expect(blockProblem({ id: 's', kind: 'stat', source: 'my_requests_plain', title: '' }, [olp, list])).toMatch(/escribiendo/);
    expect(blockProblem({ id: 'x', kind: 'stat', source: 'nope', title: '' }, [olp])).toMatch(/origen/);
  });

  it('writes a definition the page parser and the source params accept', () => {
    const blocks: BuilderBlock[] = [
      { id: '1', kind: 'chart', source: 'olp_sales_summary', title: 'Venta por "zona"', measure: 'net_sales', groupBy: 'zone', chart: 'barH' },
      { id: '2', kind: 'stat', source: 'olp_sales_summary', title: '', measure: 'net_sales' },
      { id: '3', kind: 'stat', source: 'olp_sales_summary', title: 'Facturas', measure: 'invoices' },
      { id: '4', kind: 'pivot', source: 'olp_sales_summary', title: 'Zona por mes', measure: 'net_sales', agg: 'avg', rows: 'zone', columns: 'month' },
      { id: '5', kind: 'table', source: 'olp_sales_summary', title: '', measure: 'net_sales', groupBy: 'salesperson' },
      { id: '6', kind: 'chart', source: 'olp_sales_summary', title: 'incompleta' },
    ];
    const spec = buildPageSpec({ blocks, slicers: ['zone', 'salesperson', 'not_a_dimension'], dateRange: { months: 99 } }, [olp])!;
    expect(spec.split('\n')[0]).toBe('root = Stack([filters, kpis, block1, block4, block5])');
    expect(spec).toContain('f1 = Slicer("zone", "Zona")');
    expect(spec).toContain('dates = DateRange("date", "Fecha", 24)');
    expect(spec).toContain('block1 = SourceChart("olp_sales_summary", {groupBy: "zone", measure: "net_sales"}, "barH", "Venta por \\"zona\\"")');
    expect(spec).toContain('kpi2 = SourceStat("olp_sales_summary", {measure: "net_sales"}, "Venta neta (sin IVA)")');
    expect(spec).toContain('PivotTable("olp_sales_summary", {rows: "zone", columns: "month", values: "net_sales", agg: "avg"}, "Zona por mes")');
    expect(spec).not.toContain('incompleta');
    expect(spec).not.toContain('not_a_dimension');

    const parsed = parsePageDefinition(spec);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.sources).toHaveLength(5);
    for (const node of parsed.sources) expect(checkSourceParams(node.source, node.params, node.view)).toBeNull();
    expect(parsed.filters.map((f) => f.dimension)).toEqual(['zone', 'salesperson', 'date']);
    const chart = parsed.sources.find((n) => n.view === 'chart');
    expect(chart?.title).toBe('Venta por "zona"');
    expect(chart?.chartType).toBe('barH');
  });

  it('offers filters only from the sources the page uses, and nothing when no block is ready', () => {
    expect(pageFilterOptions([], [olp]).slicers).toEqual([]);
    const opts = pageFilterOptions([{ id: '1', kind: 'stat', source: 'olp_sales_summary', title: '' }], [olp]);
    expect(opts.hasDate).toBe('date');
    expect(opts.slicers.map((d) => d.key)).not.toContain('date');
    expect(buildPageSpec({ blocks: [{ id: '1', kind: 'chart', source: 'olp_sales_summary', title: '' }], slicers: [], dateRange: null }, [olp])).toBeNull();
  });
});
