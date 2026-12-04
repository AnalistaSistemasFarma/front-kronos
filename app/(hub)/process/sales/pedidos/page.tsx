'use client';

import SalesOrdersBoard from '../SalesOrdersBoard';

/** Ventas · Pedidos de venta: same board as /process/sells/salesorders (SAPSEND «Ordenes de Venta»). */
export default function SalesOrdersPage() {
  return <SalesOrdersBoard crumbs={[{ label: 'Procesos', href: '/process' }, { label: 'Ventas', href: '/process/sales' }, { label: 'Pedidos de venta' }]} />;
}
