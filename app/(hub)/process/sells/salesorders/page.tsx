'use client';

import SalesOrdersBoard from '../../sales/SalesOrdersBoard';

/**
 * Ventas · Ordenes de Venta (menu entry /process/sells/salesorders, subprocess «Ordenes de Venta» migrated from
 * SAPSEND). Access: that subprocess or any sales offers permission in the company.
 */
export default function SellsSalesOrdersPage() {
  // Row click opens the order view and the close order modal (SAPSEND ModalViewSalesOrder / ModalAlertCancelOrder).
  return <SalesOrdersBoard crumbs={[{ label: 'Procesos', href: '/process' }, { label: 'Ventas', href: '/process/sales' }, { label: 'Ordenes de Venta' }]} />;
}
