'use client';

import { useEffect, useState } from 'react';
import { Accordion, Alert, Anchor, Badge, Group, List, Modal, Paper, ScrollArea, Skeleton, Stack, Table, Text } from '@mantine/core';
import { IconAlertCircle, IconInfoCircle } from '@tabler/icons-react';
import type { ImpactLevel, MatchReason, RecordSource, ThreatAnalysis } from '../../lib/it-dashboard/threatAnalysis';
import type { ThreatItem } from '../../lib/it-dashboard/threats';
import CompanyLogo from '../ui/CompanyLogo';
import { formatDate, formatNumber } from './assetFormat';

const LEVEL: Record<ImpactLevel, { label: string; color: string }> = {
  possible: { label: 'Posiblemente afectada', color: 'red' },
  verify: { label: 'Por verificar', color: 'orange' },
  none: { label: 'Sin coincidencias', color: 'teal' },
  'no-data': { label: 'Sin inventario', color: 'gray' },
};

const SOURCE: Record<RecordSource, string> = {
  hardware: 'Hardware',
  software: 'Software',
  internet: 'Internet',
  telephony: 'Telefonía',
  service: 'Proveedor de servicio',
  monitoring: 'Servicios',
};

const REASON: Record<MatchReason, string> = {
  product: 'Coincide el producto',
  vendor: 'Misma marca, otro producto o sin precisar',
  'unknown-mobile': 'Celular o tableta sin marca ni sistema registrado',
};

/** Impact of one alert on each company, with the actions to take (2026-12-22). */
export default function ThreatAnalysisModal({ threat, onClose }: { threat: ThreatItem | null; onClose: () => void }) {
  const [analysis, setAnalysis] = useState<ThreatAnalysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cve = threat?.cve ?? null;

  useEffect(() => {
    if (!cve) return;
    let cancelled = false;
    setAnalysis(null);
    setError(null);
    fetch(`/api/it-dashboard/threats?cve=${encodeURIComponent(cve)}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error ?? 'No se pudo analizar la alerta.');
        if (!cancelled) setAnalysis(json.analysis as ThreatAnalysis);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'No se pudo conectar con el servidor.');
      });
    return () => {
      cancelled = true;
    };
  }, [cve]);

  const count = (level: ImpactLevel) => analysis?.companies.filter((c) => c.level === level).length ?? 0;
  const t = analysis?.threat ?? threat;

  return (
    <Modal
      opened={threat != null}
      onClose={onClose}
      size='70rem'
      radius='md'
      centered
      title={
        <Group gap='xs'>
          <Text fw={700}>{`Análisis de la alerta ${threat?.cve ?? ''}`}</Text>
          {threat?.ransomware ? (
            <Badge color='red' variant='filled'>
              {'Ransomware'}
            </Badge>
          ) : null}
        </Group>
      }
    >
      {t ? (
        <Stack gap='md'>
          <Paper withBorder radius='md' p='sm'>
            <Text fw={600}>{`${t.vendor} ${t.product}`}</Text>
            <Text size='sm'>{t.name}</Text>
            <Text size='xs' c='dimmed' mt={4}>
              {t.description}
            </Text>
            <Group gap='md' mt={6}>
              <Text size='xs' c='dimmed'>{`Publicada: ${formatDate(t.dateAdded)}`}</Text>
              <Anchor href={t.url} target='_blank' rel='noopener noreferrer' size='xs'>
                {'Detalle y versiones afectadas (NVD)'}
              </Anchor>
              {(t.references ?? []).map((u, i) => (
                <Anchor key={u} href={u} target='_blank' rel='noopener noreferrer' size='xs'>
                  {`Aviso del fabricante ${i + 1}`}
                </Anchor>
              ))}
            </Group>
            {t.requiredAction ? (
              <Text size='xs' mt={6}>
                {`Acción que pide CISA (texto original): ${t.requiredAction}`}
              </Text>
            ) : null}
          </Paper>

          {error ? (
            <Alert color='red' variant='light' icon={<IconAlertCircle size={18} />}>
              {error}
            </Alert>
          ) : !analysis ? (
            <Skeleton height={260} />
          ) : (
            <>
              <Group gap='xs'>
                {(['possible', 'verify', 'no-data', 'none'] as const).map((l) => (
                  <Badge key={l} size='lg' variant='light' color={LEVEL[l].color}>
                    {`${count(l)} · ${LEVEL[l].label}`}
                  </Badge>
                ))}
              </Group>

              <Alert color='blue' variant='light' icon={<IconInfoCircle size={18} />}>
                {
                  'Compara la marca y el producto de la alerta con lo registrado en el tablero. Una coincidencia no confirma la falla: hay que revisar la versión instalada. Sin coincidencias solo significa que no hay nada registrado que coincida.'
                }
              </Alert>

              <Accordion key={analysis.threat.cve} multiple variant='separated' defaultValue={analysis.companies.filter((c) => c.level === 'possible').map((c) => String(c.companyId))}>
                {analysis.companies.map((c) => (
                  <Accordion.Item key={c.companyId} value={String(c.companyId)}>
                    <Accordion.Control>
                      <Group justify='space-between' wrap='nowrap' pr='sm'>
                        <Group gap='sm' wrap='nowrap'>
                          <CompanyLogo name={c.company} height={26} />
                          <Text fw={600} size='sm'>
                            {c.company}
                          </Text>
                        </Group>
                        <Badge color={LEVEL[c.level].color} variant='light' style={{ flexShrink: 0 }}>
                          {LEVEL[c.level].label}
                        </Badge>
                      </Group>
                    </Accordion.Control>
                    <Accordion.Panel>
                      <Stack gap='sm'>
                        <Text size='xs' c='dimmed'>
                          {`${formatNumber(c.reviewed)} registros revisados · ${formatNumber(c.possibleCount)} coinciden con el producto · ${formatNumber(c.verifyCount)} por verificar`}
                        </Text>
                        {c.matches.length ? (
                          <ScrollArea.Autosize mah={240} type='auto'>
                            <Table fz='xs' striped>
                              <Table.Thead>
                                <Table.Tr>
                                  <Table.Th>{'Módulo'}</Table.Th>
                                  <Table.Th>{'Registro'}</Table.Th>
                                  <Table.Th>{'Datos registrados'}</Table.Th>
                                  <Table.Th>{'Motivo'}</Table.Th>
                                </Table.Tr>
                              </Table.Thead>
                              <Table.Tbody>
                                {c.matches.map((m, i) => (
                                  <Table.Tr key={i}>
                                    <Table.Td>{SOURCE[m.source]}</Table.Td>
                                    <Table.Td>{m.name}</Table.Td>
                                    <Table.Td>{m.detail || '—'}</Table.Td>
                                    <Table.Td>{REASON[m.reason]}</Table.Td>
                                  </Table.Tr>
                                ))}
                              </Table.Tbody>
                            </Table>
                          </ScrollArea.Autosize>
                        ) : null}
                        {c.possibleCount + c.verifyCount > c.matches.length ? (
                          <Text size='xs' c='dimmed'>
                            {`Se muestran los primeros ${c.matches.length}.`}
                          </Text>
                        ) : null}
                        <Text size='sm' fw={600}>
                          {'Recomendaciones y acciones'}
                        </Text>
                        <List type='ordered' size='sm' spacing={4}>
                          {c.actions.map((a) => (
                            <List.Item key={a}>{a}</List.Item>
                          ))}
                        </List>
                      </Stack>
                    </Accordion.Panel>
                  </Accordion.Item>
                ))}
              </Accordion>
            </>
          )}
        </Stack>
      ) : null}
    </Modal>
  );
}
