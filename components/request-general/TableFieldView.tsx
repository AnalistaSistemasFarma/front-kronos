import { ScrollArea, Table, Text } from '@mantine/core';
import { formatTableCell, type TableColumn, type TableRow } from '../../lib/requests-general/tableField';
import { isLegalizationTable, tableTotals } from '../../lib/legalizations/requestTable';

const isAmount = (column: TableColumn) => column.type === 'money' || column.type === 'number';

/** Answer of a table field, read only: money as pesos and, in the legalization table, the totals. */
export default function TableFieldView({ label, columns, rows }: { label: string; columns: TableColumn[]; rows: TableRow[] }) {
  if (columns.length === 0 || rows.length === 0) return <Text size='sm' c='dimmed'>Sin datos.</Text>;
  const totals = isLegalizationTable(label, columns) ? tableTotals(columns, rows) : null;
  return (
    <ScrollArea>
      <Table withTableBorder withColumnBorders striped>
        <Table.Thead>
          <Table.Tr>
            {columns.map((c) => <Table.Th key={c.key} ta={isAmount(c) ? 'right' : undefined}>{c.label}</Table.Th>)}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((row, i) => (
            <Table.Tr key={i}>
              {columns.map((c) => (
                <Table.Td key={c.key} ta={isAmount(c) ? 'right' : undefined} style={c.type === 'money' ? { whiteSpace: 'nowrap' } : undefined}>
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
                <Table.Th key={c.key} ta={isAmount(c) ? 'right' : undefined} style={{ whiteSpace: 'nowrap' }}>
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
