'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  SimpleGrid,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { IconAlertTriangle, IconArrowLeft, IconChecklist } from '@tabler/icons-react';
import { RequestsHeader, RequestsPage } from '../../../../../../components/request-general/list/RequestListUi';

/**
 * Detail of one adverse event report (pharmacovigilance module).
 * Same RequestsPage shell as the inbox and «Solicitudes y Tareas Asignadas».
 */

type Detail = {
  request: {
    id: number;
    consecutive: string | null;
    company: string;
    process: string;
    createdAt: string;
    status: string;
    statusId: number;
    resolution: string | null;
    resolvedAt: string | null;
  };
  summary: { serious: boolean; seriousness: string | null; drug: string | null };
  sections: { key: string; title: string; fields: { label: string; value: string }[] }[];
  tasks: {
    id: number;
    task: string;
    status: string;
    assigned: string | null;
    startDate: string | null;
    endDate: string | null;
    resolvedAt: string | null;
    resolution: string | null;
  }[];
};

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
}

function Content() {
  const sp = useSearchParams();
  const id = Number.parseInt(sp.get('id') ?? '', 10);
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!Number.isInteger(id) || id <= 0) {
      setError('No se indicó el reporte.');
      return;
    }
    fetch(`/api/pharmacovigilance/requests/${id}`, { cache: 'no-store' })
      .then(async (r) => {
        const j = (await r.json().catch(() => null)) as (Detail & { error?: string }) | null;
        if (!r.ok || !j?.request) throw new Error(j?.error || 'No se pudo cargar el reporte.');
        setData(j);
      })
      .catch((e: Error) => setError(e.message));
  }, [id]);

  const title = data
    ? `Reporte ${data.request.consecutive || `#${data.request.id}`}`
    : 'Reporte de farmacovigilancia';

  return (
    <RequestsPage>
      <RequestsHeader
        crumbs={[
          { title: 'Procesos', href: '/process' },
          { title: 'Solicitudes Farmacovigilancia', href: '/process/request-general/pharmacovigilance' },
          { title: data?.request.consecutive || (Number.isInteger(id) ? `#${id}` : 'Reporte') },
        ]}
        title={title}
        subtitle={
          data
            ? `${data.request.company} · ${data.request.process} · Recibido ${formatDateTime(data.request.createdAt)}`
            : 'Detalle del reporte de evento adverso'
        }
        actions={
          data ? (
            <>
              <Button
                variant='default'
                radius='xl'
                leftSection={<IconArrowLeft size={16} />}
                component={Link}
                href='/process/request-general/pharmacovigilance'
              >
                Volver
              </Button>
              <Button
                radius='xl'
                leftSection={<IconChecklist size={16} />}
                component={Link}
                href={`/process/request-general/view-activities?requestId=${data.request.id}&from=assigned-activities`}
              >
                Gestionar tareas
              </Button>
            </>
          ) : undefined
        }
      />

      {error ? (
        <Alert color='red' variant='light' mt='md'>
          {error}
        </Alert>
      ) : !data ? (
        <Group justify='center' py='xl'>
          <Loader size='sm' />
        </Group>
      ) : (
        <Stack gap='md' mt='md'>
          <Card shadow='sm' radius='md' withBorder p='lg'>
            <Group gap='xs' wrap='wrap'>
              {data.summary.serious && (
                <Badge color='red' size='lg' leftSection={<IconAlertTriangle size={14} />}>
                  Evento serio
                </Badge>
              )}
              <Badge variant='light' size='lg'>
                {data.request.status}
              </Badge>
              {data.summary.drug && (
                <Badge variant='outline' size='lg'>
                  {data.summary.drug}
                </Badge>
              )}
            </Group>
            {data.request.resolution && (
              <Text size='sm' mt='sm'>
                <b>Resolución:</b> {data.request.resolution} ({formatDateTime(data.request.resolvedAt)})
              </Text>
            )}
          </Card>

          <SimpleGrid cols={{ base: 1, md: 2 }}>
            {data.sections.map((s) => (
              <Card key={s.key} shadow='sm' radius='md' withBorder p='lg'>
                <Text fw={700} mb='xs'>
                  {s.title}
                </Text>
                <Stack gap={6}>
                  {s.fields.map((f) => (
                    <div key={f.label}>
                      <Text size='xs' c='dimmed'>
                        {f.label}
                      </Text>
                      <Text size='sm' style={{ whiteSpace: 'pre-wrap' }}>
                        {f.value}
                      </Text>
                    </div>
                  ))}
                </Stack>
              </Card>
            ))}
          </SimpleGrid>

          <Card shadow='sm' radius='md' withBorder p='lg'>
            <Text fw={700} mb='xs'>
              Tareas
            </Text>
            {data.tasks.length === 0 ? (
              <Text size='sm' c='dimmed'>
                El reporte aún no tiene tareas.
              </Text>
            ) : (
              <Table striped fz='sm'>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Tarea</Table.Th>
                    <Table.Th>Responsable</Table.Th>
                    <Table.Th>Estado</Table.Th>
                    <Table.Th>Vence</Table.Th>
                    <Table.Th>Resuelta</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.tasks.map((t) => (
                    <Table.Tr key={t.id}>
                      <Table.Td>{t.task}</Table.Td>
                      <Table.Td>{t.assigned ?? '—'}</Table.Td>
                      <Table.Td>{t.status}</Table.Td>
                      <Table.Td>{formatDateTime(t.endDate)}</Table.Td>
                      <Table.Td>{formatDateTime(t.resolvedAt)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </Card>
        </Stack>
      )}
    </RequestsPage>
  );
}

export default function PharmacovigilanceRequestPage() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
