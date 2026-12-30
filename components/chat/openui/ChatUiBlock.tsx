'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Box, Button, Group, Paper, Stack, Table, Text } from '@mantine/core';
import { IconArrowDownRight, IconArrowRight, IconArrowUpRight } from '@tabler/icons-react';
import { trendDownColor, trendFlatColor, trendUpColor } from '../../../lib/charts/defaults';
import { parseChatUi, type ChatUiNode } from '../../../lib/chat/openui/parse';
import { useChatUiActions } from './ChatUiActions';
import { ChartView, Sparkline, usePrefersReducedMotion } from './ChatUiCharts';
import { countUpText } from '../../../lib/my-dashboards/count-up';

/**
 * Renders one ```openui block of a chat message with SynerLink components
 * (Mantine + ChartBox + --app-* tokens, light and dark). The tree comes from
 * lib/chat/openui/parse.ts, already normalized and checked against the
 * allowlist; if the block does not pass, the source is shown as code.
 *
 * Loaded on demand (next/dynamic in ChatMarkdown) so messages without openui
 * blocks never download the parser.
 */

function SourceFallback({ source }: { source: string }) {
  return (
    <Box className='chat-ui chat-ui--fallback' data-testid='chat-ui-fallback'>
      <Text size='xs' c='dimmed' mb={4}>
        No se pudo mostrar el contenido interactivo; este es el texto original.
      </Text>
      <pre className='chat-md__pre'>
        <code className='chat-md__code-block'>{source}</code>
      </pre>
    </Box>
  );
}

/** `onRowClick` (Mis tableros): clicking a row cross-filters or drills; `selectedRow` highlights it. */
export function DataTableView({
  node,
  onRowClick,
  selectedRow,
}: {
  node: Extract<ChatUiNode, { kind: 'table' }>;
  onRowClick?: (index: number) => void;
  selectedRow?: number | null;
}) {
  return (
    <Box>
      {node.caption && (
        <Text size='sm' fw={600} mb={4}>
          {node.caption}
        </Text>
      )}
      <div className='chat-md__table-wrap'>
        <Table className='chat-md__table chat-ui__table' striped highlightOnHover withTableBorder withColumnBorders>
          <Table.Thead>
            <Table.Tr>
              {node.columns.map((c, i) => (
                <Table.Th key={i} className='chat-md__th'>
                  {c}
                </Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {node.rows.map((row, r) => (
              <Table.Tr
                key={r}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                style={onRowClick ? { cursor: 'pointer', fontWeight: selectedRow === r ? 700 : undefined } : undefined}
                bg={selectedRow === r ? 'var(--mantine-primary-color-light)' : undefined}
              >
                {row.map((cell, i) => (
                  <Table.Td key={i} className='chat-md__td'>
                    {cell}
                  </Table.Td>
                ))}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </div>
      {node.hiddenRows > 0 && (
        <Text size='xs' c='dimmed'>
          {node.hiddenRows} filas más no se muestran.
        </Text>
      )}
    </Box>
  );
}

const TREND_ICON = { up: IconArrowUpRight, down: IconArrowDownRight, flat: IconArrowRight } as const;
const TREND_COLOR = { up: trendUpColor, down: trendDownColor, flat: trendFlatColor } as const;

const COUNT_UP_MS = 800;

/**
 * KPI value that counts up/down to a new value ("Mis tableros" live edit, 2026-12-10): the first
 * value shows as is; later changes animate keeping the es-CO format of the text. Reduced motion jumps.
 */
function CountUpValue({ value }: { value: string }) {
  const reduced = usePrefersReducedMotion();
  const [shown, setShown] = useState(value);
  const fromRef = useRef(value);
  useEffect(() => {
    const from = fromRef.current;
    fromRef.current = value;
    if (reduced || from === value || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      setShown(value);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - start) / COUNT_UP_MS);
      setShown(countUpText(from, value, p));
      if (p < 1) frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [value, reduced]);
  return <>{shown}</>;
}

export function StatCardView({ node }: { node: Extract<ChatUiNode, { kind: 'stat' }> }) {
  const Icon = node.trend ? TREND_ICON[node.trend] : null;
  return (
    <Paper withBorder radius='md' p='sm' className='chat-ui__stat' style={{ minWidth: 140, flex: '1 1 140px' }}>
      <Text size='xs' c='dimmed' tt='uppercase' fw={600}>
        {node.label}
      </Text>
      <Group gap={6} align='center' wrap='nowrap'>
        <Text size='xl' fw={700} style={{ fontFamily: 'var(--font-amount, inherit)', fontVariantNumeric: 'tabular-nums' }} aria-label={node.value}>
          <CountUpValue value={node.value} />
        </Text>
        {Icon && <Icon size={18} aria-hidden />}
      </Group>
      {node.hint && (
        <Text size='xs' c='dimmed'>
          {node.hint}
        </Text>
      )}
      {node.sparkline && (
        <Sparkline
          points={node.sparkline}
          color={node.trend ? TREND_COLOR[node.trend] : 'var(--app-accent, #2563eb)'}
          label={`Tendencia de ${node.label}`}
        />
      )}
    </Paper>
  );
}

const TONE_PROPS = {
  primary: { variant: 'filled', color: 'blue' },
  danger: { variant: 'light', color: 'red' },
  default: { variant: 'default', color: undefined },
} as const;

function ApprovalCardView({ node }: { node: Extract<ChatUiNode, { kind: 'approval' }> }) {
  const actions = useChatUiActions();
  const [sending, setSending] = useState<number | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const choose = async (index: number) => {
    if (!actions || sending !== null || sent) return;
    setSending(index);
    const ok = await actions.sendReply(node.options[index].reply).catch(() => false);
    setSending(null);
    if (ok) setSent(node.options[index].label);
  };

  return (
    <Paper withBorder radius='md' p='sm' className='chat-ui__approval' data-testid='chat-ui-approval'>
      <Stack gap={6}>
        <Text size='sm' fw={700}>
          {node.title}
        </Text>
        {node.description && (
          <Text size='sm' style={{ whiteSpace: 'pre-line' }}>
            {node.description}
          </Text>
        )}
        {sent ? (
          <Badge variant='light' color='teal'>
            Respuesta enviada: {sent}
          </Badge>
        ) : (
          <Group gap='xs'>
            {node.options.map((o, i) => (
              <Button
                key={i}
                size='xs'
                {...TONE_PROPS[o.tone]}
                disabled={!actions || (sending !== null && sending !== i)}
                loading={sending === i}
                onClick={() => void choose(i)}
                title={actions ? undefined : `Responda en el chat: ${o.reply}`}
              >
                {o.label}
              </Button>
            ))}
          </Group>
        )}
        {!actions && !sent && (
          <Text size='xs' c='dimmed'>
            Para elegir, responda en la conversación con el texto de la opción.
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

export function NoticeView({ node }: { node: Extract<ChatUiNode, { kind: 'notice' }> }) {
  return (
    <Paper withBorder radius='md' p='sm' className='chat-ui__notice' data-testid='chat-ui-notice'>
      <Text size='sm' fw={600} c={node.tone === 'warning' ? 'orange' : undefined}>
        {node.title}
      </Text>
      <Text size='xs' c='dimmed'>
        {node.text}
      </Text>
    </Paper>
  );
}

function NodeView({ node }: { node: ChatUiNode }) {
  switch (node.kind) {
    case 'stack':
      return node.direction === 'row' ? (
        <Group gap='sm' align='stretch' wrap='wrap'>
          {node.children.map((child, i) =>
            child.kind === 'stat' ? (
              <NodeView key={i} node={child} />
            ) : (
              // Charts, tables and nested stacks share the row and wrap on a phone (min 240 px each).
              <Box key={i} style={{ flex: '1 1 240px', minWidth: 0, maxWidth: '100%' }}>
                <NodeView node={child} />
              </Box>
            )
          )}
        </Group>
      ) : (
        <Stack gap='sm'>
          {node.children.map((child, i) => (
            <NodeView key={i} node={child} />
          ))}
        </Stack>
      );
    case 'table':
      return <DataTableView node={node} />;
    case 'chart':
      return <ChartView node={node} />;
    case 'stat':
      return <StatCardView node={node} />;
    case 'approval':
      return <ApprovalCardView node={node} />;
    case 'notice':
      return <NoticeView node={node} />;
  }
}

/** Renders an already normalized tree (used by «Mis tableros», whose data is resolved on the server). */
export function ChatUiTree({ root }: { root: ChatUiNode }) {
  return (
    <Box className='chat-ui' data-testid='chat-ui-tree'>
      <NodeView node={root} />
    </Box>
  );
}

export default function ChatUiBlock({ source, closed }: { source: string; closed: boolean }) {
  const parsed = useMemo(() => (closed ? parseChatUi(source) : null), [source, closed]);
  if (!parsed || !parsed.ok) return <SourceFallback source={source} />;
  return (
    <Box className='chat-ui' data-testid='chat-ui-block' my={6}>
      <NodeView node={parsed.root} />
    </Box>
  );
}
