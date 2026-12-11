'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Group,
  Modal,
  Paper,
  ScrollArea,
  SegmentedControl,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  ThemeIcon,
} from '@mantine/core';
import { IconAlertCircle, IconDownload, IconShoppingCart } from '@tabler/icons-react';
import { PURCHASE_PERIODS, purchasesCsv, type PurchasePeriod, type PurchaseRow, type PurchaseSummary } from '../../lib/it-dashboard/purchases';
import { formatDate, formatMoney, formatNumber } from './assetFormat';

const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });

/**
 * «COMPRAS» (2026-12-10): hardware and software bought in a year, month,
 * week, day or date range, by Fecha de compra.
 */
export default function PurchasesModal({
  opened,
  onClose,
  companyId,
  companyName,
}: {
  opened: boolean;
  onClose: () => void;
  companyId: number | null;
  companyName: string;
}) {
  const [period, setPeriod] = useState<PurchasePeriod>('month');
  const [date, setDate] = useState(todayIso());
  const [to, setTo] = useState(todayIso());
  const [data, setData] = useState<{ range: { from: string; to: string }; rows: PurchaseRow[]; summary: PurchaseSummary } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ period, date });
      if (period === 'range') q.set('to', to);
      if (companyId != null) q.set('company', String(companyId));
      const res = await fetch(`/api/it-dashboard/purchases?${q.toString()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? 'No se pudieron cargar las compras.');
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo conectar con el servidor.');
    } finally {
      setLoading(false);
    }
  }, [period, date, to, companyId]);

  useEffect(() => {
    if (opened) void load();
  }, [opened, load]);

  const download = () => {
    if (!data) return;
    const blob = new Blob([purchasesCsv(data.rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `compras-${data.range.from}-a-${data.range.to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const s = data?.summary;
  const rangeLabel = useMemo(
    () => (data ? (data.range.from === data.range.to ? formatDate(data.range.from) : `${formatDate(data.range.from)} – ${formatDate(data.range.to)}`) : ''),
    [data]
  );

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size='90rem'
      radius='md'
      centered
      title={
        <Group gap='sm' wrap='nowrap'>
          <ThemeIcon variant='light' radius='md' size='lg' color='orange'>
            <IconShoppingCart size={20} />
          </ThemeIcon>
          <Stack gap={0}>
            <Text fw={700}>Compras</Text>
            <Text size='xs' c='dimmed'>
              {`${companyName} · Hardware y Software por fecha de compra`}
            </Text>
          </Stack>
        </Group>
      }
    >
      <Stack gap='md'>
        <Group align='flex-end' gap='sm' wrap='wrap'>
          <SegmentedControl
            value={period}
            onChange={(v) => setPeriod(v as PurchasePeriod)}
            data={PURCHASE_PERIODS.map((p) => ({ value: p.value, label: p.label }))}
          />
          <TextInput
            type='date'
            label={period === 'range' ? 'Desde' : 'Fecha de referencia'}
            description={period === 'range' ? undefined : 'Se toma el período que contiene esta fecha'}
            value={date}
            onChange={(e) => setDate(e.currentTarget.value)}
          />
          {period === 'range' ? <TextInput type='date' label='Hasta' value={to} onChange={(e) => setTo(e.currentTarget.value)} /> : null}
          <Button variant='light' leftSection={<IconDownload size={16} />} disabled={!data?.rows.length} onClick={download} ml='auto'>
            {'Descargar (Excel)'}
          </Button>
        </Group>

        {error ? (
          <Alert color='red' variant='light' icon={<IconAlertCircle size={18} />}>
            {error}
          </Alert>
        ) : null}

        {!data || loading ? (
          <Skeleton height={300} />
        ) : (
          <>
            <Text size='sm' c='dimmed'>
              {`Período: ${rangeLabel}`}
            </Text>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing='sm'>
              <Paper withBorder radius='md' p='sm'>
                <Text size='xs' c='dimmed' tt='uppercase' fw={600}>
                  Total compras
                </Text>
                <Text fw={700} size='xl'>
                  {formatMoney(s!.total)}
                </Text>
                <Text size='xs' c='dimmed'>{`${formatNumber(s!.count)} registros`}</Text>
              </Paper>
              <Paper withBorder radius='md' p='sm'>
                <Text size='xs' c='dimmed' tt='uppercase' fw={600}>
                  Hardware
                </Text>
                <Text fw={700} size='xl'>
                  {formatMoney(s!.hardware.total)}
                </Text>
                <Text size='xs' c='dimmed'>{`${formatNumber(s!.hardware.count)} activos`}</Text>
              </Paper>
              <Paper withBorder radius='md' p='sm'>
                <Text size='xs' c='dimmed' tt='uppercase' fw={600}>
                  Software
                </Text>
                <Text fw={700} size='xl'>
                  {formatMoney(s!.software.total)}
                </Text>
                <Text size='xs' c='dimmed'>{`${formatNumber(s!.software.count)} registros`}</Text>
              </Paper>
            </SimpleGrid>

            {data.rows.length === 0 ? (
              <Text size='sm' c='dimmed' ta='center' py='lg'>
                No hay compras registradas en este período. Revise que los activos y el software tengan la «Fecha de compra».
              </Text>
            ) : (
              <>
                <SimpleGrid cols={{ base: 1, md: 2 }} spacing='sm'>
                  <Paper withBorder radius='md' p='sm'>
                    <Text fw={600} size='sm' mb={6}>
                      Por empresa
                    </Text>
                    <Table fz='sm' striped>
                      <Table.Tbody>
                        {s!.byCompany.map((g) => (
                          <Table.Tr key={g.company}>
                            <Table.Td>{g.company}</Table.Td>
                            <Table.Td ta='right'>{formatNumber(g.count)}</Table.Td>
                            <Table.Td ta='right'>{formatMoney(g.total)}</Table.Td>
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </Paper>
                  <Paper withBorder radius='md' p='sm'>
                    <Text fw={600} size='sm' mb={6}>
                      Por tipo
                    </Text>
                    <Table fz='sm' striped>
                      <Table.Tbody>
                        {s!.byType.map((g) => (
                          <Table.Tr key={g.type}>
                            <Table.Td>{g.type}</Table.Td>
                            <Table.Td ta='right'>{formatNumber(g.count)}</Table.Td>
                            <Table.Td ta='right'>{formatMoney(g.total)}</Table.Td>
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </Paper>
                </SimpleGrid>

                <ScrollArea.Autosize mah={420} type='auto'>
                  <Table striped highlightOnHover fz='sm' stickyHeader>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Fecha de compra</Table.Th>
                        <Table.Th>Origen</Table.Th>
                        <Table.Th>Empresa</Table.Th>
                        <Table.Th>Tipo</Table.Th>
                        <Table.Th>Descripción</Table.Th>
                        <Table.Th>Proveedor</Table.Th>
                        <Table.Th ta='right'>Cantidad</Table.Th>
                        <Table.Th ta='right'>Costo</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {data.rows.map((r) => (
                        <Table.Tr key={`${r.source}-${r.id}`}>
                          <Table.Td>{formatDate(r.purchaseDate)}</Table.Td>
                          <Table.Td>
                            <Badge size='sm' variant='light' color={r.source === 'hardware' ? 'blue' : 'grape'}>
                              {r.source === 'hardware' ? 'Hardware' : 'Software'}
                            </Badge>
                          </Table.Td>
                          <Table.Td>{r.company}</Table.Td>
                          <Table.Td>{r.type}</Table.Td>
                          <Table.Td>{r.description}</Table.Td>
                          <Table.Td>{r.provider || '—'}</Table.Td>
                          <Table.Td ta='right'>{formatNumber(r.quantity)}</Table.Td>
                          <Table.Td ta='right'>{r.cost == null ? '—' : formatMoney(r.cost)}</Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </ScrollArea.Autosize>
              </>
            )}
          </>
        )}
      </Stack>
    </Modal>
  );
}
