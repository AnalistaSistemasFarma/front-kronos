'use client';

import { ScrollArea, Table, Text } from '@mantine/core';
import { formatTableCell, type TableColumn, type TableRow } from '../../lib/requests-general/tableField';
import { isLegalizationTable, tableTotals } from '../../lib/legalizations/requestTable';
import { ResizableTh, useColumnWidths } from '../ui/ResizableTh';
import { defaultWidths, widthsTable } from './tableColumnWidths';

const isAmount = (column: TableColumn) => column.type === 'money' || column.type === 'number';

/**
 * Answer of a table field, read only: money as pesos and, in the legalization table, the totals. Each person drags the
 * edge of a column to change its width, and the rows grow with their text.
 */
export default function TableFieldView({ label, columns, rows }: { label: string; columns: TableColumn[]; rows: TableRow[] }) {
  const { widths, total, setWidth } = useColumnWidths(widthsTable(label), defaultWidths(columns));
  if (columns.length === 0 || rows.length === 0) return <Text size='sm' c='dimmed'>Sin datos.</Text>;
  const totals = isLegalizationTable(label, columns) ? tableTotals(columns, rows) : null;
  return (
    <ScrollArea type='auto' offsetScrollbars='x'>
      <Table withTableBorder withColumnBorders striped layout='fixed' style={{ width: total }}>
        <Table.Thead>
          <Table.Tr>
            {columns.map((c) => (
              <ResizableTh key={c.key} col={c.key} width={widths[c.key]} onResize={setWidth} style={{ whiteSpace: 'normal', textAlign: isAmount(c) ? 'right' : undefined }}>
                {c.label}
              </ResizableTh>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((row, i) => (
            <Table.Tr key={i}>
              {columns.map((c) => (
                <Table.Td key={c.key} ta={isAmount(c) ? 'right' : undefined} style={{ overflowWrap: 'anywhere' }}>
                  {formatTableCell(row[c.key], c.type)}
                </Table.Td>
              ))}
            </Table.Tr>
          ))}
        </Table.Tbody>
        {totals && (
          <Table.Tfoot>
            <Table.Tr>
              {columns.map((c, i) => (
                <Table.Th key={c.key} ta={isAmount(c) ? 'right' : undefined} style={{ overflowWrap: 'anywhere' }}>
                  {c.key in totals ? formatTableCell(totals[c.key], 'money') : i === 0 ? 'Total' : ''}
                </Table.Th>
              ))}
            </Table.Tr>
          </Table.Tfoot>
        )}
      </Table>
    </ScrollArea>
  );
}
