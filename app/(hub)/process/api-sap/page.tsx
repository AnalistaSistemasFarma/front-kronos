'use client';

import dynamic from 'next/dynamic';
import { Container } from '@mantine/core';
import ApiPermissionsPanel from '@/components/administration/api-permissions/ApiPermissionsPanel';

// Welcome animation (once per browser session): loaded on demand, it is not needed to use the panel.
const NexoWelcome = dynamic(() => import('@/components/nexo-gss/NexoWelcome'), { ssr: false });

/**
 * Nexo GSS (formerly «API SAP») → «Gestión de la API SAP» (2026-11-10). Page of the subprocess with
 * that name: whoever has it manages the Nexo GSS clients here. The server checks the permission again
 * on every request (lib/api-permissions/access.ts); without it, the panel shows the notice.
 */
export default function ApiSapPage() {
  return (
    <Container size='xl' py='md'>
      <NexoWelcome />
      <ApiPermissionsPanel />
    </Container>
  );
}
