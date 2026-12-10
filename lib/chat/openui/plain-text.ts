/**
 * Plain-text / Markdown fallback of a message with ```openui blocks, for the
 * channels that cannot render SynerLink components (Teams, Telegram, email,
 * push notifications). Each block becomes readable text; a block that does
 * not pass the policy is replaced by a short notice, never by its source.
 */
import { parseChatUi, type ChatUiNode } from './parse';
import { hasOpenUiBlock, splitOpenUiSegments } from './segments';

/** User-facing notice (Spanish UI copy). */
export const OPENUI_UNAVAILABLE_NOTICE = '_(Contenido interactivo disponible en SynerLink)_';

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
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
    case 'chart': {
      const lines = node.series.map(
        (s) => `- ${s.name}: ${node.labels.map((l, i) => `${l} ${s.values[i] ?? '-'}`).join(', ')}`
      );
      return [...(node.title ? [`**${node.title}**`] : []), ...lines].join('\n');
    }
    case 'stat':
      return `**${node.label}:** ${node.value}${node.hint ? ` (${node.hint})` : ''}`;
    case 'approval': {
      const options = node.options.map((o) => `- ${o.label}: responda "${o.reply}"`);
      return [`**${node.title}**`, ...(node.description ? [node.description] : []), ...options].join('\n');
    }    case 'notice':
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
