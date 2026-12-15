'use client';

import type { CSSProperties, ReactNode } from 'react';
import { Table, type TableProps } from '@mantine/core';
import { ResizableTh, useColumnWidths } from '../../ui/ResizableTh';

/**
 * Table of the biomedical module with resizable columns, the SynerLink pattern of «Solicitudes asignadas»
 * (components/ui/ResizableTh, 2026-12-15): drag the right edge of a header to widen or narrow the column, double click
 * for the default width; each person's widths are saved (UI preferences). Fixed layout with the total width, inside a
 * horizontal scroll.
 */
export interface BiomedColumn {
  key: string;
  label?: ReactNode;
  /** Default width in px. */
  width: number;
  align?: 'left' | 'right' | 'center';
  /** Not resizable (checkbox or action columns). */
  fixed?: boolean;
}

export default function BiomedTable({
  id,
  columns,
  children,
  ...tableProps
}: { id: string; columns: BiomedColumn[]; children: ReactNode } & Omit<TableProps, 'children'> & { 'data-testid'?: string }) {
  const defaults = Object.fromEntries(columns.map((c) => [c.key, c.width]));
  const widths = useColumnWidths(`biomed-${id}`, defaults);
  return (
    <div style={{ overflowX: 'auto' }}>
      <Table {...tableProps} style={{ ...(tableProps.style as CSSProperties), tableLayout: 'fixed', minWidth: widths.total, width: '100%' }}>
        <Table.Thead>
          <Table.Tr>
            {columns.map((c) =>
              c.fixed ? (
                <Table.Th key={c.key} style={{ width: widths.widths[c.key], textAlign: c.align }}>
                  {c.label}
                </Table.Th>
              ) : (
                <ResizableTh key={c.key} col={c.key} width={widths.widths[c.key] ?? c.width} onResize={widths.setWidth} style={{ textAlign: c.align }}>
                  {c.label}
                </ResizableTh>
              )
            )}
          </Table.Tr>
        </Table.Thead>
        {children}
      </Table>
    </div>
  );
}
