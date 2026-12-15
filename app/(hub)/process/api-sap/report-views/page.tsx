'use client';

import { Container } from '@mantine/core';
import ReportViewsPanel from '@/components/administration/api-permissions/ReportViewsPanel';

/**
 * «API SAP → Gestión de la API SAP → Vistas y reportes» (2026-11-30): views that Nexo GSS publishes
 * and report users (Power Automate). The server checks the «Gestión de la API SAP» permission
 * on every request (lib/api-permissions/access.ts).
 */
export default function ApiSapReportViewsPage() {
  return (
    <Container size='xl' py='md'>
      <ReportViewsPanel />
    </Container>
  );
}
