'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Badge, Button, Divider, Group, Modal, Paper, SimpleGrid, Skeleton, Stack, Text } from '@mantine/core';
import { IconAlertCircle, IconExternalLink } from '@tabler/icons-react';
import type { HelpdeskCaseFullDetail } from '../../../lib/help-desk/dashboard/aggregate';
import CompanyLogo from '../../ui/CompanyLogo';

const STATUS_COLORS = { open: 'blue', resolved: 'green', cancelled: 'gray' } as const;

function formatDate(isoDay: string | null): string {
  if (!isoDay) return '—';
  return new Intl.DateTimeFormat('es-CO', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${isoDay}T00:00:00Z`)
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack gap={2}>
      <Text size='xs' c='dimmed' tt='uppercase' fw={600}>
        {label}
      </Text>
      <div>{typeof children === 'string' ? <Text size='sm'>{children}</Text> : children}</div>
    </Stack>
  );
}

/** Full detail of one case (Dashboard Helpdesk). `caseId` null = closed. */
export default function HelpdeskCaseDetailModal({ caseId, onClose }: { caseId: number | null; onClose: () => void }) {
  const [data, setData] = useState<HelpdeskCaseFullDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (caseId == null) return;
    let cancelled = false;
    setData(null);
    setError(null);
    setLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/help-desk/dashboard/cases/${caseId}`, { cache: 'no-store' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error ?? 'No se pudo cargar el detalle del caso.');
        if (!cancelled) setData(json as HelpdeskCaseFullDetail);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [caseId]);

  return (
    <Modal
      opened={caseId != null}
      onClose={onClose}
      size='lg'
      radius='md'
      zIndex={400}
      title={
        <Group gap='xs'>
          <Text fw={700}>Caso #{caseId}</Text>
          {data ? (
            <Badge variant='light' color={STATUS_COLORS[data.statusGroup]}>
              {data.status}
            </Badge>
          ) : null}
        </Group>
      }
    >
      {error ? (
        <Alert color='red' variant='light' icon={<IconAlertCircle size={18} />} title='Error al cargar'>
          {error}
        </Alert>
      ) : loading || !data ? (
        <Skeleton height={320} />
      ) : (
        <Stack gap='md'>
          <Text fw={600}>{data.subject}</Text>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='sm'>
            <Field label='Empresa'>
              <CompanyLogo name={data.company} />
            </Field>
            <Field label='Área'>{data.department}</Field>
            <Field label='Técnico'>{data.technician}</Field>
            <Field label='Solicitante'>{data.requesterEmail || '—'}</Field>
            <Field label='Tipo'>{data.caseType}</Field>
            <Field label='Prioridad'>{data.priority}</Field>
            <Field label='Lugar'>{data.place}</Field>
            <Field label='Categoría'>{data.category}</Field>
            <Field label='Subcategoría'>{data.subcategory}</Field>
            <Field label='Artículo (actividad)'>{data.activity}</Field>
            <Field label='Creado'>{formatDate(data.createdAt)}</Field>
            <Field label='Cierre'>
              {data.endDate
                ? `${formatDate(data.endDate)}${data.resolutionDays != null ? ` · ${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 }).format(data.resolutionDays)} días` : ''}`
                : 'Sin fecha de cierre'}
            </Field>
          </SimpleGrid>
          <Divider />
          <Field label='Descripción'>
            <Paper withBorder p='sm' radius='sm'>
              <Text size='sm' style={{ whiteSpace: 'pre-wrap' }}>
                {data.description || 'Sin descripción.'}
              </Text>
            </Paper>
          </Field>
          <Field label='Resolución'>
            <Paper withBorder p='sm' radius='sm'>
              <Text size='sm' style={{ whiteSpace: 'pre-wrap' }} c={data.resolution ? undefined : 'dimmed'}>
                {data.resolution || 'Sin resolución registrada.'}
              </Text>
            </Paper>
          </Field>
          <Group justify='flex-end'>
            <Button
              component='a'
              href={`/process/help-desk/view-ticket?id=${data.id}`}
              target='_blank'
              rel='noopener noreferrer'
              variant='light'
              rightSection={<IconExternalLink size={14} />}
            >
              Abrir el ticket completo
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
