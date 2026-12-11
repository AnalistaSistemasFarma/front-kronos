'use client';

import SalesOffersBoard from '../../sales/SalesOffersBoard';

/**
 * Ventas · Ofertas de Ventas (menu entry /process/sells/salesoffers, subprocess migrated from SAPSEND).
 * Consultation only. Access: that subprocess or any sales offers permission in the company.
 */
export default function SellsSalesOffersPage() {
  return <SalesOffersBoard crumbs={[{ label: 'Procesos', href: '/process' }, { label: 'Ventas', href: '/process/sales' }, { label: 'Ofertas de Ventas' }]} />;
}
