'use client';

/**
 * Interactive view of a "Mis tableros" page: slicers, date range, cross-filter
 * on click, drill-down with breadcrumb, pivot table, manual refresh and Excel
 * export. The browser only keeps the STATE (dimension keys and values); every
 * change is sent (debounced) to /api/my-dashboards/[id]/query, where the server
 * validates it against the source models and resolves the data with the
 * viewer's identity.
 *
 * The answer is a stream (lib/my-dashboards/stream.ts): the layout arrives first with a skeleton
 * per block, and each block fills in on its own, company by company. Stored data shows at once
 * with its time while the server refreshes it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Anchor, Badge, Box, Breadcrumbs, Button, CloseButton, Group, Loader, MultiSelect, Skeleton, Stack, Text, TextInput } from '@mantine/core';
import { IconDownload, IconFilterOff, IconPresentation, IconPrinter, IconRefresh } from '@tabler/icons-react';
import { ChartView } from '../chat/openui/ChatUiCharts';
import { DataTableView, NoticeView, StatCardView } from '../chat/openui/ChatUiBlock';
import PivotTableView from './PivotTableView';
import { toggleCrossFilter, toggleCrossFilterCell, type CrossFilter } from '../../lib/my-dashboards/cross-filter';
import { changedBlockIds, changedChipText } from '../../lib/my-dashboards/live';
import type { BlockOutline, LayoutNode, ResolvedBlock, Slicer } from '../../lib/my-dashboards/interactive';
import { applyEvent, blockNotes, dataTime, loadSummary, splitLines, STREAM_CONTENT_TYPE, type BlockNote, type DashboardView } from '../../lib/my-dashboards/stream';
import type { DateRangeValue, PivotConfig } from '../../lib/my-dashboards/model';

const DEBOUNCE_MS = 400;

interface ViewState {
  slicers: Record<string, string[]>;
  dateRange: DateRangeValue | null;
  crossFilters: CrossFilter[];
  drill: Record<string, string[]>;
  pivots: Record<string, Partial<PivotConfig>>;
}

const EMPTY: ViewState = { slicers: {}, dateRange: null, crossFilters: [], drill: {}, pivots: {} };

function toBody(state: ViewState, fresh: boolean) {
  return {
    filters: Object.entries(state.slicers)
      .filter(([, values]) => values.length > 0)
      .map(([dimension, values]) => ({ dimension, values })),
    crossFilters: state.crossFilters,
    dateRange: state.dateRange,
    drill: state.drill,
    pivots: state.pivots,
    fresh,
  };
}

/** Shape of a block while its data arrives. */
function BlockSkeleton({ outline, notes }: { outline: BlockOutline; notes: BlockNote[] }) {
  const height = outline.view === 'stat' ? 64 : outline.view === 'insights' ? 96 : 220;
  return (
    <Box
      className='dash-block'
      style={{ minWidth: 0, borderRadius: 8, border: '1px solid var(--mantine-color-default-border)' }}
      p='md'
      aria-busy='true'
      data-testid={`dashboard-skeleton-${outline.id}`}
    >
      {outline.title && (
        <Text size='sm' fw={600} mb='xs'>
          {outline.title}
        </Text>
      )}
      <Skeleton height={height} radius='sm' />
      <BlockNotes notes={notes} />
    </Box>
  );
}

function BlockNotes({ notes }: { notes: BlockNote[] }) {
  return notes.map((n) => (
    <Text key={n.text} size='xs' mt={4} c={n.tone === 'warning' ? 'var(--mantine-color-orange-text)' : 'dimmed'} data-testid={`dashboard-note-${n.tone}`}>
      {n.text}
    </Text>
  ));
}

function BlockView({
  block,
  state,
  onCross,
  onCrossCell,
  onDrill,
  onPivot,
  labels,
  changedChip,
  notes,
  outdated,
}: {
  notes: BlockNote[];
  /** Still shows the answer to the previous filters. */
  outdated: boolean;
  /** Text of the "just changed" chip when a new version changed this block (glow ~2 s). */
  changedChip?: string | null;
  block: ResolvedBlock;
  state: ViewState;
  onCross: (block: ResolvedBlock, index: number) => void;
  onCrossCell: (block: ResolvedBlock, row: number, column: number) => void;
  onDrill: (blockId: number, path: string[]) => void;
  onPivot: (blockId: number, config: Partial<PivotConfig>) => void;
  labels: Record<string, string>;
}) {
  const it = block.interaction;
  const own = state.crossFilters.find((c) => c.origin === block.id && c.dimension === it?.dimension);
  const selected = own && it?.mode === 'filter' ? it.keys.indexOf(own.value) : null;
  const ownColumn = it?.columns ? state.crossFilters.find((c) => c.origin === block.id && c.dimension === it.columns!.dimension) : undefined;
  const selectedColumn = ownColumn && it?.columns ? it.columns.keys.indexOf(ownColumn.value) : null;
  const clickable = Boolean(it);
  const onSelect = clickable ? (i: number) => onCross(block, i) : undefined;
  const onSelectCell = it?.columns ? (row: number, column: number) => onCrossCell(block, row, column) : undefined;
  const leaf = block.leaf;
  return (
    <Box
      style={{ minWidth: 0, transition: 'opacity 120ms', opacity: outdated ? 0.5 : 1 }}
      aria-busy={outdated || undefined}
      className={`dash-block${changedChip ? ' dash-block--changed' : ''}`}
      data-testid={`dashboard-block-${block.id}`}
      data-changed={changedChip ? 'true' : undefined}
    >
      {changedChip && (
        <span className='dash-block__chip' role='status'>
          {changedChip}
        </span>
      )}
      {block.drill && (
        <Group gap={6} mb={4} wrap='wrap'>
          <Breadcrumbs separator='›' separatorMargin={4}>
            <Anchor size='xs' component='button' type='button' onClick={() => onDrill(block.id, [])}>
              {block.drill.levels[0]?.label ?? 'Inicio'}
            </Anchor>
            {block.drill.path.map((value, i) => (
              <Anchor key={i} size='xs' component='button' type='button' onClick={() => onDrill(block.id, block.drill!.path.slice(0, i + 1))}>
                {value}
              </Anchor>
            ))}
          </Breadcrumbs>
          {block.interaction?.mode === 'drill' && (
            <Text size='xs' c='dimmed'>
              · clic para ver {block.drill.levels[block.drill.path.length + 1]?.label.toLowerCase() ?? 'el detalle'}
            </Text>
          )}
        </Group>
      )}
      {block.pivot ? (
        <PivotTableView title={block.title} view={block.pivot} onChange={(cfg) => onPivot(block.id, cfg)} />
      ) : leaf?.kind === 'chart' ? (
        <ChartView
          node={leaf}
          onSelect={onSelect}
          selected={selected !== null && selected >= 0 ? selected : null}
          onSelectCell={onSelectCell}
          selectedColumn={selectedColumn !== null && selectedColumn >= 0 ? selectedColumn : null}
        />
      ) : leaf?.kind === 'table' ? (
        <DataTableView node={leaf} onRowClick={onSelect} selectedRow={selected !== null && selected >= 0 ? selected : null} />
      ) : leaf?.kind === 'stat' ? (
        <StatCardView node={leaf} />
      ) : leaf?.kind === 'notice' ? (
        <NoticeView node={leaf} />
      ) : block.insights ? (
        <InsightsView title={block.title} lines={block.insights} />
      ) : null}
      {clickable && block.interaction?.mode === 'filter' && !block.drill && (
        <Text size='xs' c='dimmed' mt={2}>
          {block.interaction.columns
            ? `Clic en una celda para filtrar el resto del tablero por ${block.interaction.dimensionLabel.toLowerCase()} y ${block.interaction.columns.dimensionLabel.toLowerCase()}.`
            : `Clic en ${leaf?.kind === 'table' ? 'una fila' : 'un valor'} para filtrar el resto del tablero por ${block.interaction.dimensionLabel.toLowerCase()}.`}
        </Text>
      )}
      {block.ignored.length > 0 && (
        <Text size='xs' c='dimmed' mt={2}>
          Este bloque no usa el filtro de {[...new Set(block.ignored)].map((d) => labels[d] ?? d).join(', ')}.
        </Text>
      )}
      <BlockNotes notes={notes} />
    </Box>
  );
}

/** Section heading of a report-like page; the PDF starts a new page at each one. */
function SectionHeading({ title, subtitle, first }: { title: string; subtitle?: string; first: boolean }) {
  return (
    <Box className={first ? 'dash-section dash-section--first' : 'dash-section'} pb={6} mt='sm' style={{ borderBottom: '2px solid var(--dash-brand, var(--mantine-color-blue-8))' }}>
      <Text component='h2' fw={700} fz={22} lh={1.2} c='var(--dash-brand, var(--mantine-color-blue-9))' m={0}>
        {title}
      </Text>
      {subtitle && (
        <Text size='sm' c='dimmed'>
          {subtitle}
        </Text>
      )}
    </Box>
  );
}

/** Key findings written from the data (SourceInsights: fixed templates, no AI). */
function InsightsView({ title, lines }: { title?: string; lines: NonNullable<ResolvedBlock['insights']> }) {
  return (
    <Box className='chat-ui__stat' p='md' style={{ borderRadius: 8, border: '1px solid var(--mantine-color-default-border)' }}>
      {title && (
        <Text fw={700} mb={6}>
          {title}
        </Text>
      )}
      <Box component='ul' m={0} pl={18}>
        {lines.map((line, i) => (
          <Text component='li' key={i} size='sm' mb={4}>
            {line.map((seg, j) => (seg.strong ? <strong key={j}>{seg.text}</strong> : <span key={j}>{seg.text}</span>))}
          </Text>
        ))}
      </Box>
    </Box>
  );
}

/** First Section heading of a layout (the PDF does not break the page before it). */
function firstHeadingOf(node: LayoutNode): LayoutNode | null {
  if (node.kind === 'heading') return node;
  if (node.kind === 'stack') {
    for (const c of node.children) {
      const h = firstHeadingOf(c);
      if (h) return h;
    }
  }
  return null;
}

function LayoutView(props: {
  node: LayoutNode;
  firstHeading?: LayoutNode | null;
  changed: { ids: ReadonlySet<number>; chip: string } | null;
  view: DashboardView;
  now: number;
  state: ViewState;
  onCross: (block: ResolvedBlock, index: number) => void;
  onCrossCell: (block: ResolvedBlock, row: number, column: number) => void;
  onDrill: (blockId: number, path: string[]) => void;
  onPivot: (blockId: number, config: Partial<PivotConfig>) => void;
  labels: Record<string, string>;
}) {
  const { node, view } = props;
  if (node.kind === 'heading') return <SectionHeading title={node.title} subtitle={node.subtitle} first={node === props.firstHeading} />;
  if (node.kind === 'block') {
    const block = view.blocks.get(node.id);
    const notes = blockNotes(node.id, view.sources, Boolean(block), props.now);
    if (!block) {
      const outline = view.outlines.find((o) => o.id === node.id);
      return outline ? <BlockSkeleton outline={outline} notes={notes} /> : null;
    }
    return (
      <BlockView {...props} block={block} notes={notes} outdated={view.outdated.has(block.id)} changedChip={props.changed?.ids.has(block.id) ? props.changed.chip : null} />
    );
  }
  if (node.direction === 'row') {
    return (
      <Group gap='sm' align='stretch' wrap='wrap'>
        {node.children.map((child, i) => {
          const isStat = child.kind === 'block' && view.outlines.find((o) => o.id === child.id)?.view === 'stat';
          return (
            <Box key={i} style={isStat ? { flex: '1 1 160px', minWidth: 0 } : { flex: '1 1 280px', minWidth: 0, maxWidth: '100%' }}>
              <LayoutView {...props} node={child} />
            </Box>
          );
        })}
      </Group>
    );
  }
  return (
    <Stack gap='md'>
      {node.children.map((child, i) => (
        <LayoutView key={i} {...props} node={child} />
      ))}
    </Stack>
  );
}

function SlicerBar({ slicers, state, setState }: { slicers: Slicer[]; state: ViewState; setState: (fn: (s: ViewState) => ViewState) => void }) {
  if (slicers.length === 0) return null;
  return (
    <Group gap='sm' align='flex-end' wrap='wrap' data-testid='dashboard-slicers'>
      {slicers.map((s) =>
        s.kind === 'date' ? (
          <Group key={`d-${s.dimension}`} gap={6} align='flex-end' wrap='nowrap'>
            <TextInput
              type='date'
              size='sm'
              label={`${s.label} desde`}
              value={state.dateRange?.from ?? s.range?.from ?? ''}
              onChange={(e) => {
                const from = e.currentTarget.value;
                if (!from) return;
                setState((st) => ({ ...st, dateRange: { from, to: st.dateRange?.to ?? s.range?.to ?? from } }));
              }}
              styles={{ input: { fontSize: 16 } }}
            />
            <TextInput
              type='date'
              size='sm'
              label='hasta'
              value={state.dateRange?.to ?? s.range?.to ?? ''}
              onChange={(e) => {
                const to = e.currentTarget.value;
                if (!to) return;
                setState((st) => ({ ...st, dateRange: { from: st.dateRange?.from ?? s.range?.from ?? to, to } }));
              }}
              styles={{ input: { fontSize: 16 } }}
            />
          </Group>
        ) : (
          <MultiSelect
            key={`v-${s.dimension}`}
            size='sm'
            label={s.label}
            placeholder={(state.slicers[s.dimension] ?? []).length ? undefined : s.pending ? 'Cargando…' : 'Todos'}
            data={[...new Set([...(s.values ?? []), ...(state.slicers[s.dimension] ?? [])])]}
            value={state.slicers[s.dimension] ?? []}
            onChange={(values) => setState((st) => ({ ...st, slicers: { ...st.slicers, [s.dimension]: values.slice(0, 50) } }))}
            searchable
            clearable
            limit={100}
            maxValues={50}
            nothingFoundMessage='Sin coincidencias'
            w={220}
            styles={{ input: { fontSize: 16 } }}
          />
        )
      )}
    </Group>
  );
}

export interface DashboardChangeNotice {
  /** Increments with every new current version (agent save, own save or undo). */
  token: number;
  /** Who made the change, for the chip ("Orus acaba de cambiar esto"); null = a person. */
  author: string | null;
}

const CHANGED_HIGHLIGHT_MS = 2400;

export default function InteractiveDashboard({
  pageId,
  reloadKey,
  changeNotice = null,
}: {
  pageId: string;
  reloadKey: number;
  /** A new version arrived: once its data loads, the blocks whose definition changed glow. */
  changeNotice?: DashboardChangeNotice | null;
}) {
  const [state, setStateRaw] = useState<ViewState>(EMPTY);
  const [data, setData] = useState<DashboardView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'xlsx' | 'pptx' | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const abortRef = useRef<AbortController | null>(null);
  const freshRef = useRef(false);
  const lastBlocksRef = useRef<BlockOutline[] | null>(null);
  const pendingChangeRef = useRef<{ before: BlockOutline[] | null; author: string | null } | null>(null);
  const [changed, setChanged] = useState<{ ids: ReadonlySet<number>; chip: string } | null>(null);

  // A new version was announced: remember the blocks shown before it to diff when the data arrives.
  const noticeToken = changeNotice?.token ?? 0;
  const noticeAuthor = changeNotice?.author ?? null;
  useEffect(() => {
    if (!noticeToken) return;
    pendingChangeRef.current = { before: lastBlocksRef.current, author: noticeAuthor };
  }, [noticeToken, noticeAuthor]);

  useEffect(() => {
    if (!changed) return;
    const t = window.setTimeout(() => setChanged(null), CHANGED_HIGHLIGHT_MS);
    return () => window.clearTimeout(t);
  }, [changed]);

  const setState = useCallback((fn: (s: ViewState) => ViewState) => setStateRaw((s) => fn(s)), []);

  const load = useCallback(
    async (s: ViewState, fresh: boolean) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setError(null);
      try {
        const r = await fetch(`/api/my-dashboards/${encodeURIComponent(pageId)}/query`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: STREAM_CONTENT_TYPE },
          body: JSON.stringify(toBody(s, fresh)),
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!r.ok || !r.body) {
          const d = await r.json().catch(() => ({}));
          if (!controller.signal.aborted) setError(d.error ?? 'No se pudo consultar el tablero.');
          return;
        }
        const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
        let rest = '';
        let finished = false;
        for (;;) {
          const { done, value } = await reader.read();
          if (controller.signal.aborted) return;
          if (done) break;
          const lines = splitLines(rest, value);
          rest = lines.rest;
          for (const event of lines.messages) {
            if (event.type === 'error') setError(event.message);
            if (event.type === 'done' || event.type === 'error') finished = true;
            if (event.type !== 'layout') continue;
            const pending = pendingChangeRef.current;
            if (pending) {
              pendingChangeRef.current = null;
              const ids = changedBlockIds(pending.before, event.blocks);
              if (ids.length > 0) setChanged({ ids: new Set(ids), chip: changedChipText(pending.author) });
            }
            lastBlocksRef.current = event.blocks;
          }
          setData((view) => lines.messages.reduce(applyEvent, view));
          setNow(Date.now());
        }
        if (!finished) setError('La conexión se cortó antes de terminar. Pulse Actualizar para continuar.');
      } catch (e) {
        if ((e as Error).name !== 'AbortError') setError('No se pudo consultar el tablero.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [pageId]
  );

  // Debounced re-query on every state change (and on "Actualizar" / a new version).
  useEffect(() => {
    const fresh = freshRef.current;
    freshRef.current = false;
    const t = window.setTimeout(() => void load(state, fresh), fresh ? 0 : DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [state, load, reloadKey]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  const blocks = data?.blocks;
  const summary = useMemo(() => loadSummary(data?.sources ?? []), [data?.sources]);
  const labels = useMemo(() => {
    const out: Record<string, string> = {};
    for (const s of data?.slicers ?? []) out[s.dimension] = s.label;
    for (const b of data?.blocks.values() ?? []) {
      if (b.interaction) out[b.interaction.dimension] ??= b.interaction.dimensionLabel;
      if (b.interaction?.columns) out[b.interaction.columns.dimension] ??= b.interaction.columns.dimensionLabel;
      for (const l of b.drill?.levels ?? []) out[l.key] ??= l.label;
    }
    return out;
  }, [data]);

  const onCross = useCallback(
    (block: ResolvedBlock, index: number) => {
      const it = block.interaction;
      if (!it) return;
      const value = it.keys[index];
      if (value === undefined) return;
      if (it.mode === 'drill') {
        setState((s) => ({ ...s, drill: { ...s.drill, [block.id]: [...(block.drill?.path ?? []), value] } }));
        return;
      }
      setState((s) => ({ ...s, crossFilters: toggleCrossFilter(s.crossFilters, { dimension: it.dimension, value, origin: block.id }) }));
    },
    [setState]
  );
  const onCrossCell = useCallback(
    (block: ResolvedBlock, row: number, column: number) => {
      const it = block.interaction;
      const rowValue = it?.keys[row];
      const columnValue = it?.columns?.keys[column];
      if (!it || it.mode !== 'filter' || rowValue === undefined || columnValue === undefined) return;
      setState((s) => ({
        ...s,
        crossFilters: toggleCrossFilterCell(
          s.crossFilters,
          { dimension: it.dimension, value: rowValue, origin: block.id },
          { dimension: it.columns!.dimension, value: columnValue, origin: block.id }
        ),
      }));
    },
    [setState]
  );
  const onDrill = useCallback((blockId: number, path: string[]) => setState((s) => ({ ...s, drill: { ...s.drill, [blockId]: path } })), [setState]);
  const onPivot = useCallback(
    (blockId: number, config: Partial<PivotConfig>) => setState((s) => ({ ...s, pivots: { ...s.pivots, [blockId]: { ...(s.pivots[blockId] ?? {}), ...config } } })),
    [setState]
  );

  const refresh = () => {
    freshRef.current = true;
    setState((s) => ({ ...s }));
  };

  const exportFile = async (format: 'xlsx' | 'pptx') => {
    setExporting(format);
    setError(null);
    try {
      const r = await fetch(`/api/my-dashboards/${encodeURIComponent(pageId)}/export${format === 'pptx' ? '?format=pptx' : ''}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(toBody(state, false)),
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        setError(d.error ?? 'No se pudo exportar el tablero.');
        return;
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? `tablero-${pageId}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(null);
    }
  };

  const chips: Array<{ key: string; text: string; clear: () => void }> = [
    ...Object.entries(state.slicers)
      .filter(([, v]) => v.length > 0)
      .map(([dim, values]) => ({
        key: `s-${dim}`,
        text: `${labels[dim] ?? dim}: ${values.length > 3 ? `${values.slice(0, 3).join(', ')} y ${values.length - 3} más` : values.join(', ')}`,
        clear: () => setState((s) => ({ ...s, slicers: { ...s.slicers, [dim]: [] } })),
      })),
    ...state.crossFilters.map((c) => ({
      key: `c-${c.origin}-${c.dimension}`,
      text: `${labels[c.dimension] ?? c.dimension}: ${c.value}${blocks?.get(c.origin)?.title ? ` (desde ${blocks!.get(c.origin)!.title})` : ''}`,
      clear: () => setState((s) => ({ ...s, crossFilters: s.crossFilters.filter((x) => x !== c) })),
    })),
    ...(state.dateRange
      ? [{ key: 'date', text: `Fechas: ${state.dateRange.from} a ${state.dateRange.to}`, clear: () => setState((s) => ({ ...s, dateRange: null })) }]
      : []),
  ];

  return (
    <Stack gap='sm'>
      <Group justify='space-between' wrap='wrap' gap='xs'>
        <Text size='xs' c='dimmed' role='status' data-testid='dashboard-data-time'>
          {[
            summary.asOf ? `Datos ${dataTime(summary.asOf, now)}` : loading ? 'Consultando…' : '',
            loading && data ? (summary.total > 0 && summary.done < summary.total ? `actualizando (${summary.done} de ${summary.total})` : 'actualizando') : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        <Group gap='xs'>
          <Button size='xs' variant='default' leftSection={<IconRefresh size={14} />} onClick={refresh} loading={loading}>
            Actualizar
          </Button>
          <Button size='xs' variant='light' leftSection={<IconDownload size={14} />} onClick={() => void exportFile('xlsx')} loading={exporting === 'xlsx'} disabled={!data || exporting !== null}>
            Exportar a Excel
          </Button>
          <Button size='xs' variant='light' leftSection={<IconPresentation size={14} />} onClick={() => void exportFile('pptx')} loading={exporting === 'pptx'} disabled={!data || exporting !== null}>
            Exportar a PowerPoint
          </Button>
          <Button size='xs' variant='subtle' leftSection={<IconPrinter size={14} />} onClick={() => window.print()} disabled={!data}>
            PDF
          </Button>
        </Group>
      </Group>
      {data && <SlicerBar slicers={data.slicers} state={state} setState={setState} />}
      {chips.length > 0 && (
        <Group gap={6} wrap='wrap' data-testid='dashboard-filter-chips'>
          {chips.map((c) => (
            <Badge
              key={c.key}
              variant='light'
              size='lg'
              radius='sm'
              style={{ textTransform: 'none', fontWeight: 500 }}
              rightSection={<CloseButton size='xs' aria-label={`Quitar filtro ${c.text}`} onClick={c.clear} />}
            >
              {c.text}
            </Badge>
          ))}
          <Button size='compact-xs' variant='subtle' leftSection={<IconFilterOff size={14} />} onClick={() => setState((s) => ({ ...EMPTY, pivots: s.pivots }))}>
            Quitar filtros
          </Button>
        </Group>
      )}
      {error && (
        <Alert color='red' variant='light'>
          {error}
        </Alert>
      )}
      {!data && loading ? (
        <Group justify='center' py='xl'>
          <Loader size='sm' />
        </Group>
      ) : (
        data && (
          <Box pos='relative' className='chat-ui' data-testid='interactive-dashboard'>
            <LayoutView node={data.layout} firstHeading={firstHeadingOf(data.layout)} changed={changed} view={data} now={now} state={state} onCross={onCross} onCrossCell={onCrossCell} onDrill={onDrill} onPivot={onPivot} labels={labels} />
          </Box>
        )
      )}
    </Stack>
  );
}
