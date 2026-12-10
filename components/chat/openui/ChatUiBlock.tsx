'use client';

import { useMemo, useState } from 'react';
import { Badge, Box, Button, Group, Paper, Stack, Table, Text } from '@mantine/core';
import { IconArrowDownRight, IconArrowRight, IconArrowUpRight } from '@tabler/icons-react';
import type { ChartData, ChartOptions } from 'chart.js';
import { ChartBox } from '../../charts/ChartBox';
import { useDashboardChartPalette } from '../../dashboard/useDashboardChartPalette';
import { parseChatUi, type ChatUiNode } from '../../../lib/chat/openui/parse';
import { useChatUiActions } from './ChatUiActions';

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

function DataTableView({ node }: { node: Extract<ChatUiNode, { kind: 'table' }> }) {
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
              <Table.Tr key={r}>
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

function ChartView({ node }: { node: Extract<ChatUiNode, { kind: 'chart' }> }) {
  const { categoricalPalette, labelColor } = useDashboardChartPalette();
  const data = useMemo(
    () => ({
      labels: node.labels,
      datasets: node.series.map((s, i) => {
        const color = categoricalPalette[i % categoricalPalette.length];
        return {
          label: s.name,
          data: s.values,
          backgroundColor: color,
          borderColor: color,
          borderWidth: node.chartType === 'line' ? 2 : 0,
          tension: 0.3,
        };
      }),
    }),
    [node, categoricalPalette]
  );
  const options = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: node.series.length > 1, labels: { color: labelColor } },
        title: { display: false },
      },
      scales: {
        x: { ticks: { color: labelColor } },
        y: { ticks: { color: labelColor }, beginAtZero: true },
      },
    }),
    [node.series.length, labelColor]
  );
  return (
    <Box>
      {node.title && (
        <Text size='sm' fw={600} mb={4}>
          {node.title}
        </Text>
      )}
      {node.chartType === 'line' ? (
        <ChartBox type='line' data={data as ChartData<'line'>} options={options as ChartOptions<'line'>} height={220} />
      ) : (
        <ChartBox type='bar' data={data as ChartData<'bar'>} options={options as ChartOptions<'bar'>} height={220} />
      )}
    </Box>
  );
}

const TREND_ICON = { up: IconArrowUpRight, down: IconArrowDownRight, flat: IconArrowRight } as const;

function StatCardView({ node }: { node: Extract<ChatUiNode, { kind: 'stat' }> }) {
  const Icon = node.trend ? TREND_ICON[node.trend] : null;
  return (
    <Paper withBorder radius='md' p='sm' className='chat-ui__stat' style={{ minWidth: 140, flex: '1 1 140px' }}>
      <Text size='xs' c='dimmed' tt='uppercase' fw={600}>
        {node.label}
      </Text>
      <Group gap={6} align='center' wrap='nowrap'>
        <Text size='xl' fw={700}>
          {node.value}
        </Text>
        {Icon && <Icon size={18} aria-hidden />}
      </Group>
      {node.hint && (
        <Text size='xs' c='dimmed'>
          {node.hint}
        </Text>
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
        {node.description && <Text size='sm'>{node.description}</Text>}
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

function NoticeView({ node }: { node: Extract<ChatUiNode, { kind: 'notice' }> }) {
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
          {node.children.map((child, i) => (
            <NodeView key={i} node={child} />
          ))}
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
