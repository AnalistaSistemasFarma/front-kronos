'use client';

import { Container } from '@mantine/core';
import ReportViewsPanel from '@/components/administration/api-permissions/ReportViewsPanel';

/**
 * API SAP → Gestión de la API SAP → «Vistas y reportes» (2026-11-30): vistas que publica Nexo GSS
 * y usuarios de reportes (Power Automate). El servidor valida el permiso «Gestión de la API SAP»
 * en cada consulta (lib/api-permissions/access.ts).
 */
export default function ApiSapReportViewsPage() {
  return (
    <Container size='xl' py='md'>
      <ReportViewsPanel />
    </Container>
  );
}
