/**
 * OpenUI component library for SynerLink chat messages (Phase 1 pilot).
 *
 * Agents can answer with a fenced ```openui block written in OpenUI Lang
 * (https://openui.com/docs/openui-lang). The parser comes from
 * `@openuidev/lang-core`; the RENDERING is ours (components/chat/openui), so
 * every block is drawn with SynerLink components, tokens and brand — never with
 * the OpenUI default library.
 *
 * The allowlist is CLOSED: adding a component here is a security decision.
 * Data binding (Query/Mutation), `$state` variables and `@Run`/`@OpenUrl`
 * actions are rejected by the parser policy in ./parse.ts. A button can only
 * post a reply message in the conversation, which then goes through the normal
 * agent and permission flow.
 *
 * This module has no React dependency, so the system prompt for agents can be
 * generated on the server or in a script.
 */
import { createLibrary, defineComponent } from '@openuidev/lang-core';
import { z } from 'zod/v4';

/** Hard limits applied while normalizing a parsed block (see ./parse.ts). */
export const OPENUI_LIMITS = {
  /** Characters of one openui block. */
  maxSourceChars: 20_000,
  /** openui blocks rendered per message; the rest are shown as source. */
  maxBlocksPerMessage: 5,
  /** Nesting of Stack containers. */
  maxDepth: 3,
  /** Children of one Stack. */
  maxChildren: 12,
  maxTableColumns: 12,
  maxTableRows: 200,
  maxCellChars: 300,
  maxChartLabels: 60,
  maxChartSeries: 6,
  /** Slices of a pie/donut and stages of a funnel. */
  maxChartSlices: 12,
  /** Rows (Y labels) of a heatmap; its columns use maxChartLabels. */
  maxHeatmapRows: 24,
  /** Cells (rows x columns) of a heatmap. */
  maxHeatmapCells: 600,
  /** Points of a StatCard sparkline. */
  maxSparklinePoints: 60,
  /** Characters of a unit such as "%", "COP" or "días". */
  maxUnitChars: 12,
  /** Decimals shown when formatting numbers. */
  maxDecimals: 4,
  maxApprovalOptions: 4,
  maxReplyChars: 500,
  maxLabelChars: 60,
  maxTextChars: 600,
} as const;

const cell = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const DataTable = defineComponent({
  name: 'DataTable',
  description:
    'Data table. columns are the header labels; rows is a list of rows, each a list of cell values in column order.',
  props: z.object({
    columns: z.array(z.string()).describe('Header labels'),
    rows: z.array(z.array(cell)).describe('Rows; each row has one value per column'),
    caption: z.string().optional().describe('Short title shown above the table'),
  }),
  component: null,
});

/** Chart kinds. 'bar' and 'line' are the original ones; the rest were added on 2026-12-10. */
export const CHART_TYPES = [
  'bar',
  'barH',
  'stacked',
  'stackedH',
  'line',
  'area',
  'pie',
  'donut',
  'combo',
  'funnel',
  'gauge',
  'heatmap',
] as const;
export type ChartKind = (typeof CHART_TYPES)[number];

/** Kinds that draw only the FIRST series (extra series are dropped). */
export const SINGLE_SERIES_CHART_TYPES: readonly ChartKind[] = ['pie', 'donut', 'funnel', 'gauge'];

export const chartOptionsSchema = z
  .object({
    unit: z.string().optional().describe('Unit appended to values, e.g. "%", "días", "COP"'),
    currency: z.boolean().optional().describe('true formats values as Colombian pesos ($ 1.234.567)'),
    decimals: z.number().optional().describe('Decimals to show (0-4); numbers use es-CO format 1.234,5'),
    target: z.number().optional().describe('gauge: goal the value is compared with (100 %)'),
    max: z.number().optional().describe('gauge: end of the scale (default: the larger of target and value)'),
    rightUnit: z.string().optional().describe('combo: unit of the secondary (right) axis of the line series'),
  })
  .describe('Formatting options');

export const Chart = defineComponent({
  name: 'Chart',
  description: [
    'Chart. labels are the categories (X axis, slices or stages); each series has one value per label.',
    'Types: "bar" vertical bars; "barH" horizontal bars (long names, rankings); "stacked" stacked bars (parts of a total); "stackedH" horizontal stacked bars (parts of a total with long names);',
    '"line" trend; "area" trend with filled area; "pie" and "donut" share of a total (first series only; donut shows the total in the center);',
    '"combo" bars plus the LAST series as a line on a secondary right axis (e.g. amount + % of goal);',
    '"funnel" stages in order (first series only, e.g. oferta -> pedido -> factura);',
    '"gauge" progress of series[0].values[0] against options.target (shows %);',
    '"heatmap" matrix: labels are the columns (X) and each series is a row (Y) named by series.name.',
  ].join(' '),
  props: z.object({
    type: z.enum(CHART_TYPES).describe('Chart kind'),
    labels: z.array(z.string()).describe('Categories: X axis, slices, stages or heatmap columns'),
    series: z
      .array(z.object({ name: z.string(), values: z.array(z.number()) }))
      .describe('Data series, e.g. [{name: "2026", values: [1, 2, 3]}]; in a heatmap each series is a row'),
    title: z.string().optional().describe('Chart title'),
    options: chartOptionsSchema.optional(),
  }),
  component: null,
});

export const StatCard = defineComponent({
  name: 'StatCard',
  description: 'KPI card: one metric with a label, an optional hint, an optional trend arrow and an optional sparkline.',
  props: z.object({
    label: z.string().describe('Metric name'),
    value: z.union([z.string(), z.number()]).describe('Metric value, already formatted if needed'),
    hint: z.string().optional().describe('Short context, e.g. "vs. mes anterior"'),
    trend: z.enum(['up', 'down', 'flat']).optional().describe('Trend arrow'),
    sparkline: z.array(z.number()).optional().describe('Recent values drawn as a mini line, e.g. [3, 5, 4, 8]'),
  }),
  component: null,
});

export const ApprovalCard = defineComponent({
  name: 'ApprovalCard',
  description:
    'Card that asks the person to choose. Each option is a button; clicking it posts the option reply text as the person\'s message in the conversation. Use it instead of "reply with a number".',
  props: z.object({
    title: z.string().describe('What needs a decision'),
    description: z.string().optional().describe('One or two sentences of context'),
    options: z
      .array(
        z.object({
          label: z.string(),
          reply: z.string(),
          tone: z.enum(['primary', 'danger', 'default']).optional(),
        })
      )
      .describe('Buttons, e.g. [{label: "Aprobar", reply: "1", tone: "primary"}]'),
  }),
  component: null,
});

export const Stack = defineComponent({
  name: 'Stack',
  description: 'Layout container that places its children in a column (default) or a row.',
  props: z.object({
    children: z.array(z.union([DataTable.ref, Chart.ref, StatCard.ref, ApprovalCard.ref, z.any()])),
    direction: z.enum(['row', 'column']).optional(),
  }),
  component: null,
});

/** Names that may appear in a block. Anything else makes the block fall back to source. */
export const ALLOWED_OPENUI_COMPONENTS = ['Stack', 'DataTable', 'Chart', 'StatCard', 'ApprovalCard'] as const;
export type AllowedOpenUiComponent = (typeof ALLOWED_OPENUI_COMPONENTS)[number];

export const chatUiLibrary = createLibrary({
  components: [Stack, DataTable, Chart, StatCard, ApprovalCard],
  root: 'Stack',
  id: 'synerlink-chat',
});

/**
 * System prompt fragment that teaches an agent how to emit SynerLink chat UI.
 * Agents append it to their instructions (Phase 1: generated on demand; see the
 * design note in the vault, research/openui-synerlink-2026-12-10).
 */
export function buildChatUiPrompt(): string {
  const body = chatUiLibrary.prompt({
    preamble:
      'You may add interactive UI to a SynerLink chat message. Write it inside a fenced code block whose language is `openui`. Keep normal Markdown text before or after the block. Never put secrets, SQL or URLs in the block.',
    additionalRules: [
      'Only static data: no Query, Mutation, $variables or @Run/@OpenUrl actions — they are rejected.',
      'A button (ApprovalCard option) only posts its reply text as the person\'s message; you must still validate permissions before acting on it.',
      `At most ${OPENUI_LIMITS.maxTableRows} table rows, ${OPENUI_LIMITS.maxTableColumns} columns, ${OPENUI_LIMITS.maxChartSeries} chart series, ${OPENUI_LIMITS.maxChartSlices} pie/donut/funnel items, ${OPENUI_LIMITS.maxHeatmapRows} heatmap rows (${OPENUI_LIMITS.maxHeatmapCells} cells) and ${OPENUI_LIMITS.maxApprovalOptions} approval options.`,
      'Write numbers as plain numbers (1234567.5, never "1.234.567"); the chart formats them in Colombian Spanish. Use options {unit: "%"} or {currency: true} instead of putting units in labels.',
      'Pick the chart for the question: trend -> line/area; compare categories -> bar/barH; parts of a total -> stacked/stackedH/pie/donut; amount + rate -> combo; process stages -> funnel; goal progress -> gauge; day x hour patterns -> heatmap.',
      'Always write a one-line plain-text summary outside the block: Teams, Telegram and email only show text.',
    ],
    examples: [
      [
        'root = Stack([kpis, chart])',
        'kpis = Stack([k1, k2], "row")',
        'k1 = StatCard("Solicitudes abiertas", 42, "hoy", "down")',
        'k2 = StatCard("Tiempo medio", "3,2 días", "últimos 30 días", "flat")',
        'chart = Chart("bar", ["Sep", "Oct", "Nov"], [{name: "Resueltas", values: [120, 135, 150]}], "Resueltas por mes")',
      ].join('\n'),
      [
        'root = Stack([kpis, combo, share])',
        'kpis = Stack([k1, goal], "row")',
        'k1 = StatCard("Ventas del mes", "$ 1.250 M", "vs. mes anterior", "up", [980, 1040, 1100, 1250])',
        'goal = Chart("gauge", ["Meta"], [{name: "Ventas", values: [1250]}], "Cumplimiento de meta", {target: 1500, unit: "M"})',
        'combo = Chart("combo", ["Sep", "Oct", "Nov"], [{name: "Ventas (M)", values: [980, 1100, 1250]}, {name: "% meta", values: [82, 91, 96]}], "Ventas y cumplimiento", {rightUnit: "%"})',
        'share = Chart("donut", ["OLP", "Farmalogica", "Ryan"], [{name: "Ventas", values: [540, 410, 300]}], "Participación por empresa")',
      ].join('\n'),
      [
        'root = ApprovalCard("¿Creo la solicitud de compra?", "Proveedor ACME, 3 ítems, $ 2.500.000", [{label: "Aprobar", reply: "1", tone: "primary"}, {label: "Rechazar", reply: "2", tone: "danger"}])',
      ].join('\n'),
    ],
  });
  return body;
}
