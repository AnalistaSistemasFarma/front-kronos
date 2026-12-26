'use client';

import Link from 'next/link';
import { Alert, Anchor, Badge, Button, Card, Group, Modal, ScrollArea, SimpleGrid, Stack, Table, Text, Timeline } from '@mantine/core';
import { IconClipboardList, IconHistory, IconMessage, IconPackage, IconReportMoney, IconUser } from '@tabler/icons-react';
import { brandText } from '../../../../lib/brand/config';

/**
 * Sales offer view of the «Logs Proceso Ventas» board (SAPSEND ModalViewQuotation) with the SynerLink layout:
 * customer block, credit block (limit, limit with tolerance, balance, «porcentaje de paso»), trace of the process,
 * items (price vs list price, warehouse, requested, approved and backorder quantities) and comments. Read only: in
 * SynerLink the actions on an offer (send, retake, cancel, edit) are done in its request, through the authorization
 * flow; the view links to it when the offer has one.
 */

export interface OfferLogDetail {
  /** Drafts (offer in process) or Quotations (source quotation). */
  entity?: 'Drafts' | 'Quotations';
  offer: {
    docEntry: number; docNum: number; docDate: string; dueDate: string; cardCode: string; cardName: string; numAtCard: string;
    total: number; vat: number; currency: string; open: boolean; state: string | null; stateLabel: string; createdBy: string;
    address: string; comments: string; interComments: string; orderCreated: string; cancelled: string; cancelReason: string;
  };
  lines: {
    itemCode: string; description: string; currency: string; price: number; listPrice: number | null; warehouse: string;
    requested: number | null; approved: number; backorder: number; inOrder: boolean;
  }[];
  trace: string[];
  credit: { limit: number; limitWithTolerance: number; pctTolerance: number; balance: number; overPct: number | null } | null;
  quotationNum: number | null;
  requestId: number | null;
}

const money = (v: number | null | undefined) => (v == null ? '—' : `$ ${Math.round(v).toLocaleString('es-CO')}`);
const qty = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('es-CO', { maximumFractionDigits: 2 }));

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Group gap='xs' wrap='nowrap' align='flex-start'>
      <Text size='sm' c='dimmed' w={190} style={{ flexShrink: 0 }}>{label}</Text>
      <Text size='sm' component='div' style={{ whiteSpace: 'pre-line' }}>{children || '—'}</Text>
    </Group>
  );
}

export default function SalesOfferLogModal({ detail, onClose }: { detail: OfferLogDetail | null; onClose: () => void }) {
  const o = detail?.offer;
  const c = detail?.credit;
  return (
    <Modal
      opened={Boolean(detail)} onClose={onClose} size='90%' centered
      title={
        <Group gap='sm'>
          <IconClipboardList size={22} style={{ color: 'var(--mantine-primary-color-filled)' }} />
          <Text fw={700} fz='lg'>{`Oferta de venta origen ${detail?.quotationNum ?? '—'}`}</Text>
          {o && detail?.entity !== 'Quotations' && <Text size='sm' c='dimmed'>{`Borrador ${o.docNum}`}</Text>}
          {o && (o.open ? (o.stateLabel ? <Badge variant='light'>{o.stateLabel}</Badge> : null) : <Badge color='gray' variant='light'>Cerrada</Badge>)}
        </Group>
      }
    >
      {detail && o && (
        <>
          {detail.requestId ? (
            <Alert color='blue' variant='light' mb='md'>
              {'Las acciones sobre esta oferta (enviar, retomar, cancelar o editar) se hacen en su solicitud: '}
              <Anchor component={Link} href={`/process/request-general/view-request?id=${detail.requestId}`} fw={600}>{`Solicitud #${detail.requestId}`}</Anchor>
            </Alert>
          ) : (
            <Alert color='gray' variant='light' mb='md'>{brandText('Esta oferta no tiene solicitud en SynerLink (se creó en SAPSEND o en SAP). Vista de solo lectura.')}</Alert>
          )}

          <SimpleGrid cols={{ base: 1, lg: 3 }} mb='md'>
            <Card withBorder radius='md' p='md'>
              <Group gap={6} mb='xs'><IconUser size={16} /><Text fw={600} size='sm'>Cliente</Text></Group>
              <Field label='Cliente (NIT)'>{o.cardCode}</Field>
              <Field label='Nombre'>{o.cardName}</Field>
              <Field label='Referencia'>{o.numAtCard}</Field>
              <Field label={'Fecha de contabilización'}>{o.docDate}</Field>
              <Field label='Fecha de entrega'>{o.dueDate}</Field>
              <Field label='Creado por'>{o.createdBy}</Field>
            </Card>
            <Card withBorder radius='md' p='md'>
              <Group gap={6} mb='xs'><IconReportMoney size={16} /><Text fw={600} size='sm'>{'Destino y crédito'}</Text></Group>
              <Field label='Destino'>{o.address}</Field>
              {c ? (
                <>
                  <Field label={'Límite de crédito'}>{money(c.limit)}</Field>
                  <Field label={`Límite con el ${c.pctTolerance} %`}>{money(c.limitWithTolerance)}</Field>
                  <Field label='Saldo'>{money(c.balance)}</Field>
                  <Field label='Porcentaje de paso'>
                    {c.overPct == null ? '—' : <Text span size='sm' fw={600} c={c.overPct > c.pctTolerance ? 'red' : c.overPct > 0 ? 'orange' : 'green'}>{`${c.overPct.toLocaleString('es-CO')} %`}</Text>}
                  </Field>
                </>
              ) : (
                <Text size='sm' c='dimmed'>{'No se pudo leer el crédito del cliente.'}</Text>
              )}
            </Card>
            <Card withBorder radius='md' p='md'>
              <Group gap={6} mb='xs'><IconHistory size={16} /><Text fw={600} size='sm'>Trazabilidad</Text></Group>
              {detail.trace.length ? (
                <ScrollArea.Autosize mah={260} type='auto'>
                  <Timeline bulletSize={12} lineWidth={2} active={detail.trace.length - 1}>
                    {detail.trace.map((t, i) => <Timeline.Item key={i}><Text size='xs'>{t}</Text></Timeline.Item>)}
                  </Timeline>
                </ScrollArea.Autosize>
              ) : (
                <Text size='sm' c='dimmed'>{'Sin trazabilidad registrada.'}</Text>
              )}
            </Card>
          </SimpleGrid>

          <Group gap={6} mb='xs'><IconPackage size={16} /><Text fw={600} size='sm'>{'Artículos'}</Text></Group>
          <ScrollArea type='auto'>
            <Table withTableBorder striped verticalSpacing={4} style={{ minWidth: 1000 }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{'Número de artículo'}</Table.Th><Table.Th>{'Detalle del artículo'}</Table.Th>
                  <Table.Th style={{ textAlign: 'right' }}>{'Precio'}</Table.Th><Table.Th style={{ textAlign: 'right' }}>{'Precio en lista de precios'}</Table.Th>
                  <Table.Th>{'Almacén'}</Table.Th><Table.Th style={{ textAlign: 'right' }}>{'Cantidad solicitada'}</Table.Th>
                  <Table.Th style={{ textAlign: 'right' }}>{'Cantidad aprobada'}</Table.Th><Table.Th style={{ textAlign: 'right' }}>{'Cantidad en backorder'}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {detail.lines.map((l, i) => {
                  const priceDiffers = l.listPrice == null || l.listPrice !== l.price;
                  return (
                    <Table.Tr key={i} style={l.inOrder ? { opacity: 0.75 } : undefined}>
                      <Table.Td>
                        <Text size='sm'>{l.itemCode}</Text>
                        {l.inOrder && <Badge size='xs' variant='light' color='teal'>{'En orden'}</Badge>}
                      </Table.Td>
                      <Table.Td>{l.description}</Table.Td>
                      <Table.Td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <Text size='sm' c={priceDiffers ? 'orange' : undefined} fw={priceDiffers ? 600 : undefined}>{`${l.currency || o.currency} ${Math.round(l.price).toLocaleString('es-CO')}`}</Text>
                      </Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{money(l.listPrice)}</Table.Td>
                      <Table.Td>{l.warehouse}</Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{qty(l.requested)}</Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{qty(l.approved)}</Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}><Text size='sm' c={l.backorder > 0 ? 'orange' : 'dimmed'}>{qty(l.backorder)}</Text></Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea>

          <SimpleGrid cols={{ base: 1, md: 2 }} mt='md'>
            <Card withBorder radius='md' p='sm'>
              <Group gap={6} mb={4}><IconMessage size={16} /><Text fw={600} size='sm'>Comentario interno</Text></Group>
              <Text size='sm' c={o.interComments ? undefined : 'dimmed'} style={{ whiteSpace: 'pre-line' }}>{o.interComments || 'Sin comentario interno.'}</Text>
            </Card>
            <Card withBorder radius='md' p='sm'>
              <Group gap={6} mb={4}><IconMessage size={16} /><Text fw={600} size='sm'>Comentario</Text></Group>
              <Text size='sm' c={o.comments ? undefined : 'dimmed'} style={{ whiteSpace: 'pre-line' }}>{o.comments || 'Sin comentario.'}</Text>
            </Card>
          </SimpleGrid>

          <Group justify='flex-end' mt='md' gap='lg' style={{ position: 'sticky', bottom: 0, background: 'var(--mantine-color-body)', paddingTop: 8, paddingBottom: 4 }}>
            <Stack gap={0} align='flex-end'>
              <Text size='xs' c='dimmed'>{`IVA ${money(o.vat)}`}</Text>
              <Text fz={22} fw={700}>{`Total oferta: ${o.currency || 'COP'} ${Math.round(o.total).toLocaleString('es-CO')}`}</Text>
            </Stack>
            <Button variant='default' onClick={onClose}>Cerrar</Button>
          </Group>
        </>
      )}
    </Modal>
  );
}
