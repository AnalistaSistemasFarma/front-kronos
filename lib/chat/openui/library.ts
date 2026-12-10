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

export const Chart = defineComponent({
  name: 'Chart',
  description: 'Bar or line chart. labels are the X axis categories; each series has one value per label.',
  props: z.object({
    type: z.enum(['bar', 'line']).describe('Chart kind'),
    labels: z.array(z.string()).describe('X axis categories'),
    series: z
      .array(z.object({ name: z.string(), values: z.array(z.number()) }))
      .describe('Data series, e.g. [{name: "2026", values: [1, 2, 3]}]'),
    title: z.string().optional().describe('Chart title'),
  }),
  component: null,
});

export const StatCard = defineComponent({
  name: 'StatCard',
  description: 'KPI card: one metric with a label, an optional hint and an optional trend arrow.',
  props: z.object({
    label: z.string().describe('Metric name'),
    value: z.union([z.string(), z.number()]).describe('Metric value, already formatted if needed'),
    hint: z.string().optional().describe('Short context, e.g. "vs. mes anterior"'),
    trend: z.enum(['up', 'down', 'flat']).optional().describe('Trend arrow'),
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
      `At most ${OPENUI_LIMITS.maxTableRows} table rows, ${OPENUI_LIMITS.maxTableColumns} columns, ${OPENUI_LIMITS.maxChartSeries} chart series and ${OPENUI_LIMITS.maxApprovalOptions} approval options.`,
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
        'root = ApprovalCard("¿Creo la solicitud de compra?", "Proveedor ACME, 3 ítems, $ 2.500.000", [{label: "Aprobar", reply: "1", tone: "primary"}, {label: "Rechazar", reply: "2", tone: "danger"}])',
      ].join('\n'),
    ],
  });
  return body;
}
