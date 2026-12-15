'use client';

import { useEffect, useState } from 'react';
import { ActionIcon, Alert, Button, Group, Paper, ScrollArea, SimpleGrid, Skeleton, Stack, Table, Text, TextInput, ThemeIcon, Title } from '@mantine/core';
import { IconAlertCircle, IconDeviceFloppy, IconHistory, IconTrash } from '@tabler/icons-react';
import type { SoftwareUpdate } from '../../lib/it-dashboard/knowledge';
import { formatDate, text } from './assetFormat';

const todayBogota = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

/** Update history of a software record (2026-12-01): date, version and what changed. */
export default function SoftwareUpdatesPanel({ softwareId }: { softwareId: number }) {
  const url = `/api/it-dashboard/software/${softwareId}/updates`;
  const [rows, setRows] = useState<SoftwareUpdate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState(todayBogota());
  const [version, setVersion] = useState('');
  const [description, setDescription] = useState('');

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    fetch(url, { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error ?? 'No se pudo cargar el historial.');
        if (!cancelled) setRows((j.updates ?? []) as SoftwareUpdate[]);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'No se pudo conectar con el servidor.');
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  const call = async (method: 'POST' | 'DELETE', body?: unknown, item?: number) => {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(item ? `${url}?item=${item}` : url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? 'No se pudo guardar.');
      setRows((j.updates ?? []) as SoftwareUpdate[]);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo conectar con el servidor.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <Paper withBorder radius='md' p='md'>
      <Stack gap='sm'>
        <Group gap='xs'>
          <ThemeIcon variant='light' size='sm' radius='md'>
            <IconHistory size={14} />
          </ThemeIcon>
          <Title order={6}>Actualizaciones</Title>
        </Group>
        {error ? (
          <Alert icon={<IconAlertCircle size={18} />} color='red' variant='light'>
            {error}
          </Alert>
        ) : null}
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing='sm'>
          <TextInput size='xs' type='date' label='Fecha' value={date} onChange={(e) => setDate(e.currentTarget.value)} />
          <TextInput size='xs' label='Versión' placeholder='2.4.1, build 2026-11…' value={version} onChange={(e) => setVersion(e.currentTarget.value)} />
          <TextInput size='xs' label='Qué se actualizó' value={description} onChange={(e) => setDescription(e.currentTarget.value)} />
        </SimpleGrid>
        <Group justify='flex-end'>
          <Button
            size='xs'
            leftSection={<IconDeviceFloppy size={14} />}
            loading={busy}
            onClick={async () => {
              if (await call('POST', { updateDate: date, version, description })) {
                setVersion('');
                setDescription('');
              }
            }}
          >
            Registrar actualización
          </Button>
        </Group>
        {!rows ? (
          error ? null : <Skeleton height={40} />
        ) : rows.length === 0 ? (
          <Text size='sm' c='dimmed'>
            Aún no hay actualizaciones registradas.
          </Text>
        ) : (
          <ScrollArea.Autosize mah={220} type='auto'>
            <Table striped withTableBorder fz='sm'>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Fecha</Table.Th>
                  <Table.Th>Versión</Table.Th>
                  <Table.Th>Descripción</Table.Th>
                  <Table.Th>Registró</Table.Th>
                  <Table.Th aria-label='Acciones' />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((u) => (
                  <Table.Tr key={u.id}>
                    <Table.Td>{formatDate(u.updateDate)}</Table.Td>
                    <Table.Td>{text(u.version)}</Table.Td>
                    <Table.Td>{text(u.description)}</Table.Td>
                    <Table.Td>{text(u.createdBy)}</Table.Td>
                    <Table.Td>
                      <ActionIcon
                        size='sm'
                        variant='subtle'
                        color='red'
                        aria-label='Eliminar actualización'
                        onClick={() => {
                          if (window.confirm('¿Eliminar esta actualización del historial?')) void call('DELETE', undefined, u.id);
                        }}
                      >
                        <IconTrash size={14} />
                      </ActionIcon>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea.Autosize>
        )}
      </Stack>
    </Paper>
  );
}
