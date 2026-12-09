'use client';

import SalesOfferLogsBoard from '../../sales/SalesOfferLogsBoard';

/**
 * Ventas · Logs Proceso Ventas (menu entry /process/sells/logsells, subprocess «Logs Proceso Ventas» migrated from
 * SAPSEND). Access: that subprocess or any sales offers permission in the company.
 */
export default function SellsLogsPage() {
  return <SalesOfferLogsBoard crumbs={[{ label: 'Procesos', href: '/process' }, { label: 'Ventas', href: '/process/sales' }, { label: 'Logs Proceso Ventas' }]} />;
}
