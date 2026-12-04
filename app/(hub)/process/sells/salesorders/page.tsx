'use client';

import SalesOrdersBoard from '../../sales/SalesOrdersBoard';

/**
 * Ventas · Ordenes de Venta (menu entry /process/sells/salesorders, subprocess «Ordenes de Venta» migrated from
 * SAPSEND). Access: that subprocess or any sales offers permission in the company.
 */
export default function SellsSalesOrdersPage() {
  // The order view of this board is defined in a next step (Nicolas Rojas, 2026-12-04): board only for now.
  return <SalesOrdersBoard showDetail={false} crumbs={[{ label: 'Procesos', href: '/process' }, { label: 'Ventas', href: '/process/sales' }, { label: 'Ordenes de Venta' }]} />;
}
