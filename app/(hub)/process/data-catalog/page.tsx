'use client';

/**
 * "Catálogo de datos" (2026-12-10): approved SQL views for "Mis tableros", without code changes.
 * Access: subprocess /process/data-catalog (the API answers 403 to anyone else). Also reachable
 * from Administración → Usuarios → "Catálogo de datos".
 */
import DashboardPageShell from '@/components/dashboard/DashboardPageShell';
import DataCatalogPanel from '@/components/data-catalog/DataCatalogPanel';

export default function DataCatalogPage() {
  return (
    <DashboardPageShell title='Catálogo de datos' description='Orígenes de datos aprobados para Mis tableros: campos, reglas de filas, acceso y prueba como otro usuario.'>
      <DataCatalogPanel />
    </DashboardPageShell>
  );
}
