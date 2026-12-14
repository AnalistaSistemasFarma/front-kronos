'use client';

/**
 * Visual builder of "Mis tableros" (2026-12-14): pick a data source (a view of the catalog), the kind
 * of block and its fields with controls; lib/my-dashboards/builder.ts writes the definition. Only the
 * fields the viewer may see arrive here (the server sends the effective model).
 */
import { ActionIcon, Badge, Button, Card, Group, MultiSelect, NumberInput, Select, Stack, Switch, Text, TextInput, Tooltip } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconChartBar, IconLayoutGrid, IconList, IconNumber, IconTable, IconTrash } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import {
  AGG_LABELS,
  BLOCK_KIND_LABELS,
  BUILDER_CHART_TYPES,
  blockProblem,
  pageFilterOptions,
  type BuilderBlock,
  type BuilderBlockKind,
  type BuilderPage,
  type BuilderSource,
} from '@/lib/my-dashboards/builder';

const KIND_ICONS: Record<BuilderBlockKind, ReactNode> = {
  stat: <IconNumber size={16} />,
  chart: <IconChartBar size={16} />,
  table: <IconTable size={16} />,
  list: <IconList size={16} />,
  pivot: <IconLayoutGrid size={16} />,
};

const KIND_HINTS: Record<BuilderBlockKind, string> = {
  stat: 'Un número grande: el total de una medida.',
  chart: 'Una medida agrupada por un campo.',
  table: 'Una medida agrupada por un campo, en tabla.',
  list: 'Las filas del origen, una por una.',
  pivot: 'Filas y columnas cruzadas; quien la ve puede cambiarlas.',
};

let counter = 0;
const newId = () => `b${Date.now().toString(36)}${(counter++).toString(36)}`;

export function newBlock(kind: BuilderBlockKind, sources: readonly BuilderSource[], sourceKey?: string): BuilderBlock {
  const source = sources.find((s) => s.key === sourceKey) ?? sources.find((s) => s.model) ?? sources[0];
  const measure = source?.model?.measures[0];
  const groupable = source?.model?.dimensions.filter((d) => d.groupable) ?? [];
  return {
    id: newId(),
    kind,
    source: source?.key ?? '',
    title: '',
    measure: kind === 'list' ? undefined : measure?.key,
    agg: undefined,
    groupBy: kind === 'chart' || kind === 'table' ? groupable[0]?.key : undefined,
    chart: kind === 'chart' ? 'bar' : undefined,
    rows: kind === 'pivot' ? groupable[0]?.key : undefined,
    columns: kind === 'pivot' ? groupable[1]?.key : undefined,
  };
}

interface Props {
  sources: BuilderSource[];
  value: BuilderPage;
  onChange(next: BuilderPage): void;
}

export default function DashboardBuilder({ sources, value, onChange }: Props) {
  const setBlocks = (blocks: BuilderBlock[]) => onChange({ ...value, blocks });
  const update = (id: string, patch: Partial<BuilderBlock>) => setBlocks(value.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const move = (index: number, delta: number) => {
    const next = [...value.blocks];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    setBlocks(next);
  };
  const filters = pageFilterOptions(value.blocks, sources);
  const sourceOptions = sources.map((s) => ({ value: s.key, label: s.model ? s.label : `${s.label} (solo detalle)` }));

  return (
    <Stack gap='sm'>
      <div>
        <Text size='sm' fw={600}>
          1. Agregue bloques
        </Text>
        <Text size='xs' c='dimmed'>
          Cada bloque usa un origen de datos (una vista) y los campos que usted elija. Solo ve los orígenes y campos que tiene habilitados.
        </Text>
      </div>
      <Group gap='xs'>
        {(Object.keys(BLOCK_KIND_LABELS) as BuilderBlockKind[]).map((kind) => (
          <Tooltip key={kind} label={KIND_HINTS[kind]} withArrow>
            <Button size='xs' variant='light' leftSection={KIND_ICONS[kind]} onClick={() => setBlocks([...value.blocks, newBlock(kind, sources)])} disabled={sources.length === 0}>
              {BLOCK_KIND_LABELS[kind]}
            </Button>
          </Tooltip>
        ))}
      </Group>

      {value.blocks.length === 0 && (
        <Text size='sm' c='dimmed'>
          Aún no hay bloques. Empiece con un indicador o una gráfica.
        </Text>
      )}

      {value.blocks.map((block, index) => {
        const source = sources.find((s) => s.key === block.source);
        const dims = (source?.model?.dimensions ?? []).filter((d) => d.groupable).map((d) => ({ value: d.key, label: d.label }));
        const measures = (source?.model?.measures ?? []).map((m) => ({ value: m.key, label: m.label }));
        const measure = source?.model?.measures.find((m) => m.key === block.measure);
        const aggs = (measure?.aggregations ?? []).map((a) => ({ value: a, label: AGG_LABELS[a] ?? a }));
        const problem = blockProblem(block, sources);
        return (
          <Card key={block.id} withBorder radius='md' p='sm'>
            <Group justify='space-between' wrap='nowrap' mb='xs'>
              <Badge variant='light' leftSection={KIND_ICONS[block.kind]}>
                {BLOCK_KIND_LABELS[block.kind]}
              </Badge>
              <Group gap={4} wrap='nowrap'>
                <ActionIcon variant='subtle' aria-label='Subir' disabled={index === 0} onClick={() => move(index, -1)}>
                  <IconArrowUp size={16} />
                </ActionIcon>
                <ActionIcon variant='subtle' aria-label='Bajar' disabled={index === value.blocks.length - 1} onClick={() => move(index, 1)}>
                  <IconArrowDown size={16} />
                </ActionIcon>
                <ActionIcon variant='subtle' color='red' aria-label='Quitar bloque' onClick={() => setBlocks(value.blocks.filter((b) => b.id !== block.id))}>
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
            </Group>
            <Group grow align='flex-start' wrap='wrap' gap='sm'>
              <Select
                label='Origen de datos'
                data={sourceOptions}
                value={block.source || null}
                onChange={(key) => {
                  const fresh = newBlock(block.kind, sources, key ?? undefined);
                  update(block.id, { ...fresh, id: block.id, title: block.title });
                }}
                allowDeselect={false}
                searchable
                style={{ minWidth: 200 }}
              />
              {block.kind !== 'list' && (
                <Select
                  label={block.kind === 'pivot' ? 'Valores' : 'Qué medir'}
                  data={measures}
                  value={block.measure ?? null}
                  onChange={(m) => update(block.id, { measure: m ?? undefined, agg: undefined })}
                  allowDeselect={false}
                  style={{ minWidth: 160 }}
                />
              )}
              {block.kind !== 'list' && aggs.length > 1 && (
                <Select
                  label='Cálculo'
                  data={aggs}
                  value={block.agg ?? measure?.defaultAggregation ?? null}
                  onChange={(a) => update(block.id, { agg: a ?? undefined })}
                  allowDeselect={false}
                  style={{ minWidth: 120 }}
                />
              )}
              {(block.kind === 'chart' || block.kind === 'table') && (
                <Select label='Agrupar por' data={dims} value={block.groupBy ?? null} onChange={(g) => update(block.id, { groupBy: g ?? undefined })} allowDeselect={false} searchable style={{ minWidth: 160 }} />
              )}
              {block.kind === 'chart' && (
                <Select
                  label='Tipo de gráfica'
                  data={BUILDER_CHART_TYPES.map((c) => ({ value: c.value, label: c.label }))}
                  value={block.chart ?? 'bar'}
                  onChange={(c) => update(block.id, { chart: (c ?? 'bar') as BuilderBlock['chart'] })}
                  allowDeselect={false}
                  style={{ minWidth: 150 }}
                />
              )}
              {block.kind === 'pivot' && (
                <>
                  <Select label='Filas' data={dims} value={block.rows ?? null} onChange={(r) => update(block.id, { rows: r ?? undefined })} allowDeselect={false} searchable style={{ minWidth: 150 }} />
                  <Select label='Columnas' data={dims} value={block.columns ?? null} onChange={(c) => update(block.id, { columns: c ?? undefined })} allowDeselect={false} searchable style={{ minWidth: 150 }} />
                </>
              )}
              <TextInput label='Título (opcional)' placeholder='Se arma solo' value={block.title} onChange={(e) => update(block.id, { title: e.currentTarget.value })} maxLength={200} style={{ minWidth: 180 }} />
            </Group>
            {problem && (
              <Text size='xs' c='yellow.8' mt={6}>
                {problem}
              </Text>
            )}
          </Card>
        );
      })}

      {value.blocks.length > 0 && (
        <Stack gap={6}>
          <Text size='sm' fw={600}>
            2. Filtros de la página (opcional)
          </Text>
          <MultiSelect
            label='Filtros'
            description='Quien vea el tablero podrá filtrar todos los bloques por estos campos.'
            placeholder={filters.slicers.length ? 'Elija campos' : 'Los bloques elegidos no tienen campos para filtrar'}
            data={filters.slicers.map((d) => ({ value: d.key, label: d.label }))}
            value={value.slicers.filter((k) => filters.slicers.some((d) => d.key === k))}
            onChange={(slicers) => onChange({ ...value, slicers })}
            maxValues={7}
            disabled={filters.slicers.length === 0}
            searchable
            clearable
          />
          {filters.hasDate && (
            <Group gap='sm' align='flex-end'>
              <Switch
                label='Filtro de fechas'
                checked={value.dateRange !== null}
                onChange={(e) => onChange({ ...value, dateRange: e.currentTarget.checked ? { months: 6 } : null })}
              />
              {value.dateRange && (
                <NumberInput
                  label='Meses por defecto'
                  min={1}
                  max={24}
                  value={value.dateRange.months}
                  onChange={(n) => onChange({ ...value, dateRange: { months: typeof n === 'number' ? n : 6 } })}
                  w={160}
                />
              )}
            </Group>
          )}
        </Stack>
      )}
    </Stack>
  );
}
