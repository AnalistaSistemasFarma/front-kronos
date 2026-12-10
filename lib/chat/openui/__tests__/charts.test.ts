import { describe, expect, it } from 'vitest';
import { parseChatUi, type ChatUiNode } from '../parse';
import { openUiToPlainText } from '../plain-text';
import { buildChatUiPrompt, CHART_TYPES, OPENUI_LIMITS } from '../library';
import { formatChartValue, formatPercent } from '../format';
import { ALL_CHARTS_SAMPLE } from '../__fixtures__/all-charts-sample';

/** Rich chart kinds of the OpenUI Chart component (2026-12-10). */

type ChartLeaf = Extract<ChatUiNode, { kind: 'chart' }>;

function chart(source: string): ChartLeaf {
  const result = parseChatUi(source);
  if (!result.ok) throw new Error(result.reason);
  if (result.root.kind !== 'chart') throw new Error('not a chart');
  return result.root;
}

const reason = (source: string) => {
  const r = parseChatUi(source);
  return r.ok ? null : r.reason;
};

const two = '[{name: "A", values: [1, 2, 3]}, {name: "B", values: [4, 5, 6]}]';
const labels = '["Ene", "Feb", "Mar"]';

function collectCharts(node: ChatUiNode): ChartLeaf[] {
  if (node.kind === 'chart') return [node];
  if (node.kind === 'stack') return node.children.flatMap(collectCharts);
  return [];
}

describe('Chart types', () => {
  it.each(['bar', 'barH', 'stacked', 'stackedH', 'line', 'area', 'combo', 'heatmap'] as const)('%s keeps every series', (type) => {
    const c = chart(`root = Chart("${type}", ${labels}, ${two}, "T")`);
    expect(c.chartType).toBe(type);
    expect(c.series).toHaveLength(2);
    expect(c.labels).toEqual(['Ene', 'Feb', 'Mar']);
  });

  it.each(['pie', 'donut', 'funnel'] as const)('%s keeps only the first series', (type) => {
    const c = chart(`root = Chart("${type}", ${labels}, ${two})`);
    expect(c.chartType).toBe(type);
    expect(c.series).toEqual([{ name: 'A', values: [1, 2, 3] }]);
  });

  it('keeps the original bar and line syntax working', () => {
    expect(chart(`root = Chart("bar", ${labels}, ${two})`).format).toBeUndefined();
    expect(chart(`root = Chart("line", ${labels}, ${two}, "Título")`).title).toBe('Título');
  });

  it('rejects unknown kinds', () => {
    expect(reason(`root = Chart("radar", ${labels}, ${two})`)).not.toBeNull();
  });

  it('reads formatting options', () => {
    const c = chart(`root = Chart("bar", ${labels}, ${two}, "T", {unit: "%", decimals: 9, currency: false, rightUnit: "días"})`);
    expect(c.format).toEqual({ unit: '%', decimals: OPENUI_LIMITS.maxDecimals, rightUnit: 'días' });
    expect(chart(`root = Chart("bar", ${labels}, ${two}, "T", {currency: true})`).format).toEqual({ currency: true });
    expect(reason(`root = Chart("bar", ${labels}, ${two}, "T", {currency: "sí"})`)).not.toBeNull();
    expect(reason(`root = Chart("bar", ${labels}, ${two}, "T", [1])`)).not.toBeNull();
  });

  it('combo needs bars and a line', () => {
    expect(reason(`root = Chart("combo", ${labels}, [{name: "A", values: [1, 2, 3]}])`)).toMatch(/combo/);
  });

  it('pie, donut and funnel reject negative values', () => {
    for (const type of ['pie', 'donut', 'funnel']) {
      expect(reason(`root = Chart("${type}", ${labels}, [{name: "A", values: [1, -2, 3]}])`)).toMatch(/negative/);
    }
  });

  it('gauge needs a target or max and may omit labels', () => {
    const c = chart('root = Chart("gauge", [], [{name: "Ventas", values: [80]}], "Meta", {target: 100})');
    expect(c).toMatchObject({ chartType: 'gauge', target: 100, labels: [] });
    expect(reason('root = Chart("gauge", ["Meta"], [{name: "Ventas", values: [80]}])')).toMatch(/target/);
    expect(reason('root = Chart("gauge", ["Meta"], [{name: "Ventas", values: [0]}], "x", {max: 0})')).toMatch(/scale/);
  });

  it('heatmap allows more rows than series and caps cells', () => {
    const rows = (n: number, cols: number) =>
      Array.from({ length: n }, (_, r) => `{name: "r${r}", values: [${Array.from({ length: cols }, () => 1).join(', ')}]}`).join(', ');
    const cols = (n: number) => `[${Array.from({ length: n }, (_, i) => `"c${i}"`).join(', ')}]`;
    expect(chart(`root = Chart("heatmap", ${cols(12)}, [${rows(OPENUI_LIMITS.maxHeatmapRows, 12)}])`).series).toHaveLength(
      OPENUI_LIMITS.maxHeatmapRows
    );
    expect(reason(`root = Chart("heatmap", ${cols(12)}, [${rows(OPENUI_LIMITS.maxHeatmapRows + 1, 12)}])`)).toMatch(/more than/);
    expect(reason(`root = Chart("heatmap", ${cols(30)}, [${rows(24, 30)}])`)).toMatch(/cells/);
    expect(reason(`root = Chart("bar", ${labels}, [${rows(OPENUI_LIMITS.maxChartSeries + 1, 3)}])`)).toMatch(/more than/);
  });

  it('limits slices of pie/donut/funnel', () => {
    const many = Array.from({ length: OPENUI_LIMITS.maxChartSlices + 1 }, (_, i) => `"s${i}"`).join(', ');
    const values = Array.from({ length: OPENUI_LIMITS.maxChartSlices + 1 }, () => 1).join(', ');
    expect(reason(`root = Chart("pie", [${many}], [{name: "A", values: [${values}]}])`)).toMatch(/more than/);
    expect(chart(`root = Chart("bar", [${many}], [{name: "A", values: [${values}]}])`).labels).toHaveLength(OPENUI_LIMITS.maxChartSlices + 1);
  });

  it('rejects non-numeric values', () => {
    expect(reason(`root = Chart("bar", ${labels}, [{name: "A", values: ["1", 2, 3]}])`)).not.toBeNull();
  });
});

describe('StatCard sparkline', () => {
  it('accepts a list of numbers', () => {
    const r = parseChatUi('root = StatCard("Ventas", "$ 10", "mes", "up", [1, 2, 3])');
    expect(r).toMatchObject({ ok: true, root: { kind: 'stat', sparkline: [1, 2, 3] } });
  });

  it('ignores a single point and rejects text or too many points', () => {
    expect(parseChatUi('root = StatCard("Ventas", 10, "mes", "up", [1])')).toMatchObject({ ok: true, root: { sparkline: undefined } });
    expect(parseChatUi('root = StatCard("Ventas", 10, "mes", "up", ["a", "b"])').ok).toBe(false);
    const many = Array.from({ length: OPENUI_LIMITS.maxSparklinePoints + 1 }, (_, i) => i).join(', ');
    expect(parseChatUi(`root = StatCard("Ventas", 10, "mes", "up", [${many}])`).ok).toBe(false);
  });
});

describe('number formatting (es-CO)', () => {
  it('uses dot thousands and comma decimals', () => {
    expect(formatChartValue(1234567)).toBe('1.234.567');
    expect(formatChartValue(1234.5)).toBe('1.234,5');
    expect(formatChartValue(12.345, { decimals: 1, unit: '%' })).toBe('12,3 %');
    expect(formatChartValue(3, { unit: 'días' })).toBe('3 días');
  });

  it('formats Colombian pesos', () => {
    expect(formatChartValue(2500000, { currency: true })).toBe('$ 2.500.000');
    expect(formatChartValue(-1500, { currency: true })).toBe('-$ 1.500');
    expect(formatChartValue(2500000, { currency: true, unit: 'COP' })).toBe('$ 2.500.000');
  });

  it('formats percentages', () => {
    expect(formatPercent(104.2)).toBe('104 %');
    expect(formatPercent(7.25)).toBe('7,3 %');
  });
});

describe('plain-text fallback per chart kind', () => {
  const text = (source: string) => openUiToPlainText(`\`\`\`openui\n${source}\n\`\`\``);

  it('series charts list every value with format', () => {
    const out = text(`root = Chart("bar", ${labels}, [{name: "Ventas", values: [1000, 2500.5, 3]}], "Ventas", {currency: true})`);
    expect(out).toContain('**Ventas**');
    expect(out).toContain('- Ventas: Ene $ 1.000, Feb $ 2.501, Mar $ 3');
  });

  it('combo uses the right unit for the line', () => {
    const out = text(`root = Chart("combo", ${labels}, [{name: "Ventas", values: [10, 20, 30]}, {name: "Meta", values: [80, 90, 101]}], "C", {currency: true, rightUnit: "%"})`);
    expect(out).toContain('- Ventas: Ene $ 10');
    expect(out).toContain('- Meta: Ene 80 %, Feb 90 %, Mar 101 %');
  });

  it('pie and donut show shares and total', () => {
    const out = text('root = Chart("donut", ["OLP", "Ryan"], [{name: "Ventas", values: [75, 25]}], "Participación")');
    expect(out).toContain('- OLP: 75 (75 %)');
    expect(out).toContain('- Ryan: 25 (25 %)');
    expect(out).toContain('- Total: 100');
  });

  it('funnel shows the stages in order with conversion', () => {
    const out = text('root = Chart("funnel", ["Ofertas", "Pedidos", "Facturas"], [{name: "Docs", values: [200, 100, 50]}])');
    expect(out).toContain('1. Ofertas: 200');
    expect(out).toContain('2. Pedidos: 100 (50 % del inicio)');
    expect(out).toContain('3. Facturas: 50 (25 % del inicio)');
  });

  it('gauge shows value against target', () => {
    const out = text('root = Chart("gauge", ["Meta"], [{name: "Ventas", values: [900]}], "Cumplimiento", {target: 1000, unit: "M"})');
    expect(out).toContain('- Meta: 900 M de 1.000 M (90 % de la meta)');
  });

  it('heatmap becomes a Markdown table', () => {
    const out = text('root = Chart("heatmap", ["8", "9"], [{name: "Lun", values: [1, 2]}, {name: "Mar", values: [3, 4]}], "Por hora")');
    expect(out).toContain('| | 8 | 9 |');
    expect(out).toContain('| Lun | 1 | 2 |');
    expect(out).toContain('| Mar | 3 | 4 |');
  });

  it('StatCard sparkline is listed', () => {
    expect(text('root = StatCard("Ventas", 10, "mes", "up", [1, 2, 3])')).toContain('tendencia: 1 → 2 → 3');
  });
});

describe('sample with every chart kind', () => {
  it('parses and uses each kind once at least', () => {
    const r = parseChatUi(ALL_CHARTS_SAMPLE);
    expect(r.ok ? 'ok' : r.reason).toBe('ok');
    if (!r.ok) return;
    const kinds = new Set(collectCharts(r.root).map((c) => c.chartType));
    expect([...kinds].sort()).toEqual([...CHART_TYPES].sort());
    expect(ALL_CHARTS_SAMPLE.length).toBeLessThan(OPENUI_LIMITS.maxSourceChars);
    const out = openUiToPlainText(`\`\`\`openui\n${ALL_CHARTS_SAMPLE}\n\`\`\``);
    expect(out).toContain('Embudo oferta → pedido → factura');
    expect(out).not.toContain('Chart(');
  });

  it('the agent prompt documents every kind and the formatting options', () => {
    const prompt = buildChatUiPrompt();
    for (const type of CHART_TYPES) expect(prompt).toContain(`"${type}"`);
    expect(prompt).toContain('sparkline');
    expect(prompt).toContain('rightUnit');
    expect(parseChatUi(prompt.split('## Examples')[1]?.split('\n\n')[2] ?? '').ok).toBe(true);
  });
});
