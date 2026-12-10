import { describe, expect, it } from 'vitest';
import { hasOpenUiBlock, splitOpenUiSegments } from '../segments';
import { parseChatUi } from '../parse';
import { openUiToPlainText, OPENUI_UNAVAILABLE_NOTICE } from '../plain-text';
import { buildChatUiPrompt, OPENUI_LIMITS } from '../library';

/**
 * OpenUI in chat messages (Phase 1 pilot). The block is written by a language
 * model that reads emails and tickets, so the policy must fail closed: anything
 * outside the allowlist falls back to source/plain text.
 */

const dashboard = [
  'root = Stack([kpis, chart, table])',
  'kpis = Stack([k1, k2], "row")',
  'k1 = StatCard("Abiertas", 42, "hoy", "down")',
  'k2 = StatCard("Tiempo medio", "3,2 días")',
  'chart = Chart("bar", ["Sep", "Oct"], [{name: "Resueltas", values: [120, 135]}], "Por mes")',
  'table = DataTable(["Empresa", "Casos"], [["OLP", 10], ["Ryan", 4]], "Detalle")',
].join('\n');

const approval =
  'root = ApprovalCard("¿Creo la solicitud?", "Proveedor ACME", [{label: "Aprobar", reply: "1", tone: "primary"}, {label: "Rechazar", reply: "2", tone: "danger"}])';

describe('segments', () => {
  it('detects openui fences only', () => {
    expect(hasOpenUiBlock('hola\n```openui\nroot = X()\n```')).toBe(true);
    expect(hasOpenUiBlock('```ts\nconst a = 1\n```')).toBe(false);
    expect(hasOpenUiBlock('texto con openui en línea')).toBe(false);
    expect(hasOpenUiBlock(null)).toBe(false);
  });

  it('splits markdown and openui blocks in order', () => {
    const segments = splitOpenUiSegments(`Resumen:\n\n\`\`\`openui\n${approval}\n\`\`\`\n\nGracias.`);
    expect(segments.map((s) => s.kind)).toEqual(['markdown', 'openui', 'markdown']);
    expect(segments[1]).toMatchObject({ kind: 'openui', source: approval, closed: true });
  });

  it('marks an unclosed block', () => {
    const segments = splitOpenUiSegments('```openui\nroot = StatCard("a", 1)');
    expect(segments).toEqual([{ kind: 'openui', source: 'root = StatCard("a", 1)', closed: false }]);
  });

  it('does not render an openui example inside another fence', () => {
    const body = '````markdown\n```openui\nroot = StatCard("a", 1)\n```\n````';
    expect(splitOpenUiSegments(body).map((s) => s.kind)).toEqual(['markdown']);
  });
});

describe('parseChatUi', () => {
  it('normalizes a dashboard with the allowed components', () => {
    const result = parseChatUi(dashboard);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.root).toMatchObject({ kind: 'stack', direction: 'column' });
    const [kpis, chart, table] = (result.root as Extract<typeof result.root, { kind: 'stack' }>).children;
    expect(kpis).toMatchObject({ kind: 'stack', direction: 'row' });
    expect(chart).toMatchObject({ kind: 'chart', chartType: 'bar', labels: ['Sep', 'Oct'] });
    expect(table).toMatchObject({ kind: 'table', columns: ['Empresa', 'Casos'], rows: [['OLP', '10'], ['Ryan', '4']] });
  });

  it('normalizes an approval card', () => {
    const result = parseChatUi(approval);
    expect(result).toMatchObject({
      ok: true,
      root: {
        kind: 'approval',
        options: [
          { label: 'Aprobar', reply: '1', tone: 'primary' },
          { label: 'Rechazar', reply: '2', tone: 'danger' },
        ],
      },
    });
  });

  it('rejects unknown components', () => {
    expect(parseChatUi('root = Stack([Html("<script>alert(1)</script>")])').ok).toBe(false);
    expect(parseChatUi('root = Iframe("https://evil.example")').ok).toBe(false);
  });

  it('rejects data binding, state and actions', () => {
    expect(parseChatUi('data = Query("sql", {q: "SELECT 1"}, [])\nroot = StatCard("a", data.count)').ok).toBe(false);
    expect(parseChatUi('m = Mutation("delete_user", {id: 1})\nroot = StatCard("a", 1)').ok).toBe(false);
    expect(parseChatUi('$x = 1\nroot = StatCard("a", $x)').ok).toBe(false);
  });

  it('rejects missing required props, garbage and empty input', () => {
    expect(parseChatUi('root = StatCard("solo etiqueta")').ok).toBe(false);
    expect(parseChatUi('esto no es openui (((').ok).toBe(false);
    expect(parseChatUi('   ').ok).toBe(false);
  });

  it('enforces size limits', () => {
    expect(parseChatUi('x'.repeat(OPENUI_LIMITS.maxSourceChars + 1))).toEqual({ ok: false, reason: 'block too long' });
    const options = Array.from({ length: OPENUI_LIMITS.maxApprovalOptions + 1 }, (_, i) => `{label: "o${i}", reply: "${i}"}`);
    expect(parseChatUi(`root = ApprovalCard("t", "d", [${options.join(', ')}])`).ok).toBe(false);
  });

  it('caps table rows and reports the hidden ones', () => {
    const rows = Array.from({ length: OPENUI_LIMITS.maxTableRows + 5 }, (_, i) => `["r${i}"]`).join(', ');
    const result = parseChatUi(`root = DataTable(["A"], [${rows}])`);
    expect(result.ok).toBe(true);
    if (result.ok && result.root.kind === 'table') {
      expect(result.root.rows).toHaveLength(OPENUI_LIMITS.maxTableRows);
      expect(result.root.hiddenRows).toBe(5);
    }
  });

  it('pads ragged rows to the header', () => {
    const result = parseChatUi('root = DataTable(["A", "B"], [["1"], ["2", "3"]])');
    expect(result).toMatchObject({ ok: true, root: { rows: [['1', ''], ['2', '3']] } });
  });
});

describe('openUiToPlainText', () => {
  it('returns the body untouched without blocks', () => {
    expect(openUiToPlainText('hola **mundo**')).toBe('hola **mundo**');
  });

  it('turns blocks into readable text for Teams/Telegram/email', () => {
    const out = openUiToPlainText(`Le propongo:\n\`\`\`openui\n${approval}\n\`\`\``);
    expect(out).toContain('Le propongo:');
    expect(out).toContain('**¿Creo la solicitud?**');
    expect(out).toContain('- Aprobar: responda "1"');
    expect(out).not.toContain('ApprovalCard');
  });

  it('renders tables as Markdown', () => {
    const out = openUiToPlainText(`\`\`\`openui\n${dashboard}\n\`\`\``);
    expect(out).toContain('| Empresa | Casos |');
    expect(out).toContain('**Abiertas:** 42 (hoy)');
  });

  it('replaces an invalid block with a notice, never with its source', () => {
    const out = openUiToPlainText('```openui\nroot = Iframe("x")\n```');
    expect(out).toBe(OPENUI_UNAVAILABLE_NOTICE);
  });
});

describe('buildChatUiPrompt', () => {
  it('documents every allowed component and the chat rules', () => {
    const prompt = buildChatUiPrompt();
    for (const name of ['Stack(', 'DataTable(', 'Chart(', 'StatCard(', 'ApprovalCard(']) {
      expect(prompt).toContain(name);
    }
    expect(prompt).toContain('openui');
    expect(prompt).toContain('no Query, Mutation');
  });
});
