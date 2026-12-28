/**
 * Plain-text / Markdown fallback of a message with ```openui blocks, for the
 * channels that cannot render SynerLink components (Teams, Telegram, email,
 * push notifications). Each block becomes readable text; a block that does
 * not pass the policy is replaced by a short notice, never by its source.
 */
import { formatChartValue, formatPercent, rightAxisFormat } from './format';
import { parseChatUi, type ChatUiNode } from './parse';
import { hasOpenUiBlock, splitOpenUiSegments } from './segments';
import { brandText } from '../../brand/config';

/** User-facing notice (Spanish UI copy). */
export const OPENUI_UNAVAILABLE_NOTICE = brandText('_(Contenido interactivo disponible en SynerLink)_');

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

type ChartNode = Extract<ChatUiNode, { kind: 'chart' }>;

/** Readable text of each chart kind (user-facing copy in Spanish). */
function chartToText(node: ChartNode): string {
  const fmt = (v: number | undefined, format = node.format) => (v === undefined ? '-' : formatChartValue(v, format));
  const title = node.title ? [`**${node.title}**`] : [];
  const first = node.series[0];
  switch (node.chartType) {
    case 'pie':
    case 'donut': {
      const total = first.values.reduce((a, b) => a + b, 0);
      const lines = node.labels.map((l, i) => {
        const v = first.values[i] ?? 0;
        return `- ${l}: ${fmt(v)} (${formatPercent(total > 0 ? (v / total) * 100 : 0)})`;
      });
      return [...title, ...lines, `- Total: ${fmt(total)}`].join('\n');
    }
    case 'funnel': {
      const top = first.values[0] ?? 0;
      const lines = node.labels.map((l, i) => {
        const v = first.values[i] ?? 0;
        const share = i > 0 && top > 0 ? ` (${formatPercent((v / top) * 100)} del inicio)` : '';
        return `${i + 1}. ${l}: ${fmt(v)}${share}`;
      });
      return [...title, ...lines].join('\n');
    }
    case 'gauge': {
      const value = first.values[0] ?? 0;
      const goal = node.target ?? node.max ?? 0;
      const pct = goal > 0 ? ` (${formatPercent((value / goal) * 100)} de la meta)` : '';
      const label = node.labels[0] ?? first.name;
      return [...title, `- ${label}: ${fmt(value)} de ${fmt(goal)}${pct}`].join('\n');
    }
    case 'heatmap': {
      const head = `| | ${node.labels.map(escapeCell).join(' | ')} |`;
      const sep = `| --- | ${node.labels.map(() => '---').join(' | ')} |`;
      const rows = node.series.map((s) => `| ${escapeCell(s.name)} | ${node.labels.map((_, i) => fmt(s.values[i])).join(' | ')} |`);
      return [...title, head, sep, ...rows].join('\n');
    }
    default: {
      const last = node.series.length - 1;
      const lines = node.series.map((s, k) => {
        const format = node.chartType === 'combo' && k === last ? rightAxisFormat(node.format) : node.format;
        return `- ${s.name}: ${node.labels.map((l, i) => `${l} ${fmt(s.values[i], format)}`).join(', ')}`;
      });
      return [...title, ...lines].join('\n');
    }
  }
}

function nodeToText(node: ChatUiNode): string {
  switch (node.kind) {
    case 'stack':
      return node.children.map(nodeToText).join('\n\n');
    case 'table': {
      const head = `| ${node.columns.map(escapeCell).join(' | ')} |`;
      const sep = `| ${node.columns.map(() => '---').join(' | ')} |`;
      const rows = node.rows.map((r) => `| ${r.map(escapeCell).join(' | ')} |`);
      const more = node.hiddenRows > 0 ? [`_(${node.hiddenRows} filas más)_`] : [];
      return [...(node.caption ? [`**${node.caption}**`] : []), head, sep, ...rows, ...more].join('\n');
    }
    case 'chart':
      return chartToText(node);
    case 'stat': {
      const spark = node.sparkline ? ` · tendencia: ${node.sparkline.map((v) => formatChartValue(v)).join(' → ')}` : '';
      return `**${node.label}:** ${node.value}${node.hint ? ` (${node.hint})` : ''}${spark}`;
    }
    case 'approval': {
      const options = node.options.map((o) => `- ${o.label}: responda "${o.reply}"`);
      return [`**${node.title}**`, ...(node.description ? [node.description] : []), ...options].join('\n');
    }
    case 'notice':
      return `**${node.title}:** ${node.text}`;
  }
}

export function openUiToPlainText(body: string): string {
  if (!hasOpenUiBlock(body)) return body;
  return splitOpenUiSegments(body)
    .map((segment) => {
      if (segment.kind === 'markdown') return segment.text;
      const parsed = segment.closed ? parseChatUi(segment.source) : null;
      return parsed?.ok ? nodeToText(parsed.root) : OPENUI_UNAVAILABLE_NOTICE;
    })
    .join('\n\n');
}
