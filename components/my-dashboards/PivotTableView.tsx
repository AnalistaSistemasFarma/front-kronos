'use client';

/**
 * Pivot table of "Mis tableros". The server computes cells, subtotals and totals
 * (lib/my-dashboards/model.ts pivot()); this view only draws them and lets the
 * viewer change rows, columns, values and aggregation among the DECLARED fields
 * the server returned in `options` (the server validates them again).
 */
import { Box, Group, Select, Table, Text } from '@mantine/core';
import { formatChartValue } from '../../lib/chat/openui/format';
import { isMissing, MISSING_TEXT, type PivotConfig } from '../../lib/my-dashboards/model';
import type { PivotView } from '../../lib/my-dashboards/interactive';

const AGG_LABELS: Record<string, string> = { sum: 'Suma', avg: 'Promedio', count: 'Conteo', min: 'Mínimo', max: 'Máximo', median: 'Mediana' };

function fmt(value: number, view: PivotView, percent = view.format === 'percent'): string {
  if (isMissing(value)) return MISSING_TEXT;
  if (percent) return formatChartValue(value, { decimals: 1, unit: '%' });
  if (view.format === 'money' && view.agg !== 'count') return formatChartValue(Math.round(value), { currency: true });
  if (view.format === 'percent' && view.agg !== 'count') return formatChartValue(value, { decimals: 1, unit: '%' });
  if (view.agg === 'avg' || view.agg === 'median') return formatChartValue(value, { decimals: 1 });
  return formatChartValue(value, { decimals: 0 });
}

export default function PivotTableView({
  title,
  view,
  onChange,
}: {
  title?: string;
  view: PivotView;
  onChange: (config: Partial<PivotConfig>) => void;
}) {
  const dims = view.options.dimensions.map((d) => ({ value: d.key, label: d.label }));
  const measure = view.options.measures.find((m) => m.key === view.config.values);
  const aggs = (measure?.aggregations ?? []).map((a) => ({ value: a, label: AGG_LABELS[a] ?? a }));
  const hasColumns = view.columnLabel !== null;
  return (
    <Box>
      {title && (
        <Text size='sm' fw={600} mb={4}>
          {title}
        </Text>
      )}
      <Group gap='xs' mb='xs' wrap='wrap' align='flex-end'>
        <Select size='xs' label='Filas' data={dims} value={view.config.rows} allowDeselect={false} onChange={(v) => v && onChange({ rows: v })} w={150} />
        <Select
          size='xs'
          label='Columnas'
          data={[{ value: '', label: '(ninguna)' }, ...dims.filter((d) => d.value !== view.config.rows)]}
          value={view.config.columns ?? ''}
          allowDeselect={false}
          onChange={(v) => onChange({ columns: v ? v : null })}
          w={150}
        />
        <Select
          size='xs'
          label='Valores'
          data={view.options.measures.map((m) => ({ value: m.key, label: m.label }))}
          value={view.config.values}
          allowDeselect={false}
          onChange={(v) => {
            if (!v) return;
            const next = view.options.measures.find((m) => m.key === v);
            onChange({ values: v, agg: next && !next.aggregations.includes(view.config.agg) ? next.aggregations[0] : view.config.agg });
          }}
          w={170}
        />
        <Select size='xs' label='Cálculo' data={aggs} value={view.config.agg} allowDeselect={false} onChange={(v) => v && onChange({ agg: v as PivotConfig['agg'] })} w={130} />
      </Group>
      <div className='chat-md__table-wrap'>
        <Table className='chat-md__table chat-ui__table' striped highlightOnHover withTableBorder withColumnBorders>
          <Table.Thead>
            <Table.Tr>
              <Table.Th className='chat-md__th'>
                {view.rowLabel}
                {hasColumns ? ` / ${view.columnLabel}` : ''}
              </Table.Th>
              {hasColumns &&
                view.columnKeys.map((c) => (
                  <Table.Th key={c} className='chat-md__th' style={{ textAlign: 'right' }}>
                    {c}
                  </Table.Th>
                ))}
              <Table.Th className='chat-md__th' style={{ textAlign: 'right' }}>
                {view.totalLabel ?? (hasColumns ? 'Total' : view.measureLabel)}
              </Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {view.rows.map((r) => (
              <Table.Tr key={r.key}>
                <Table.Td className='chat-md__td'>{r.key}</Table.Td>
                {hasColumns &&
                  r.cells.map((v, i) => (
                    <Table.Td key={i} className='chat-md__td' style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {fmt(v, view)}
                    </Table.Td>
                  ))}
                <Table.Td className='chat-md__td' style={{ textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap' }}>
                  {fmt(r.total, view, view.totalFormat === 'percent' || view.format === 'percent')}
                </Table.Td>
              </Table.Tr>
            ))}
            <Table.Tr style={{ fontWeight: 700 }}>
              <Table.Td className='chat-md__td'>Total</Table.Td>
              {hasColumns &&
                view.columnTotals.map((v, i) => (
                  <Table.Td key={i} className='chat-md__td' style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {fmt(v, view)}
                  </Table.Td>
                ))}
              <Table.Td className='chat-md__td' style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                {fmt(view.grandTotal, view, view.totalFormat === 'percent' || view.format === 'percent')}
              </Table.Td>
            </Table.Tr>
          </Table.Tbody>
        </Table>
      </div>
      <Text size='xs' c='dimmed' mt={4}>
        {view.measureLabel}
        {view.hiddenRows > 0 ? ` · ${view.hiddenRows} filas más no se muestran` : ''}
        {view.hiddenColumns > 0 ? ` · ${view.hiddenColumns} columnas más no se muestran` : ''}
      </Text>
    </Box>
  );
}
