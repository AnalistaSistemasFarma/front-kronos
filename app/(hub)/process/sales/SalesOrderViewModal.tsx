'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Anchor, Badge, Button, Card, Group, Modal, ScrollArea, SimpleGrid, Table, Text } from '@mantine/core';
import { IconDoorExit, IconFileInvoice, IconMessage, IconPackage, IconTruckDelivery } from '@tabler/icons-react';
import RelationMap, { type RelDoc } from './RelationMap';
import SalesOrderCloseModal from './SalesOrderCloseModal';
import { brandText } from '../../../../lib/brand/config';

/**
 * Sales order view (SAPSEND ModalViewSalesOrder) with the SynerLink layout: order and logistics blocks, items
 * (requested quantity vs quantity in the order, open quantity, currency, price, warehouse), customer and internal
 * comments, relation map and total. «Cerrar orden de venta» only when the server says the user may close it.
 */

export interface OrderDetail {
  order: {
    docEntry: number; docNum: number; docDate: string; dueDate: string; cardCode: string; cardName: string; numAtCard: string; shipTo: string;
    total: number; vat: number; currency: string; status: string; comments: string; interComments: string; createdBy: string;
    requestId: number | null; address: string; closeReason?: string; canClose?: boolean;
    logistics?: { destination: string; city: string; country: string; zipCode: string; pickRemark: string };
  };
  lines: {
    itemCode: string; description: string; warehouse: string; requested?: number | null; quantity: number; open: number;
    currency?: string; price: number; total: number; status: string;
  }[];
  relations: RelDoc[];
  warnings: string[];
}

const money = (v: number | null | undefined) => (v == null ? '—' : `$ ${Math.round(v).toLocaleString('es-CO')}`);
const qty = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('es-CO', { maximumFractionDigits: 2 }));
const STATUS_COLOR = new Map<string, string>([['Abierto', 'blue'], ['Cerrado', 'gray'], ['Cancelado', 'red']]);

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Group gap='xs' wrap='nowrap' align='flex-start'>
      <Text size='sm' c='dimmed' w={170} style={{ flexShrink: 0 }}>{label}</Text>
      <Text size='sm' component='div' style={{ whiteSpace: 'pre-line' }}>{children || '—'}</Text>
    </Group>
  );
}

export default function SalesOrderViewModal({ detail, companyId, onClose, onChanged }: {
  detail: OrderDetail | null;
  companyId: string | null;
  onClose: () => void;
  /** After the order is closed: refresh the board. */
  onChanged: () => void;
}) {
  const [closing, setClosing] = useState(false);
  const o = detail?.order;
  const lg = o?.logistics;

  return (
    <>
      <Modal
        opened={Boolean(detail)} onClose={onClose} size='90%' centered
        title={
          <Group gap='sm'>
            <IconFileInvoice size={22} style={{ color: 'var(--mantine-primary-color-filled)' }} />
            <Text fw={700} fz='lg'>{`Orden de venta ${o?.docNum ?? ''}`}</Text>
            {o && <Badge variant='light' color={STATUS_COLOR.get(o.status) ?? 'gray'}>{o.status}</Badge>}
          </Group>
        }
      >
        {detail && o && (
          <>
            {o.canClose && (
              <Group justify='flex-end' mb='sm'>
                <Button color='red' variant='light' leftSection={<IconDoorExit size={16} />} onClick={() => setClosing(true)}>{'Cerrar orden de venta'}</Button>
              </Group>
            )}
            {o.status !== 'Abierto' && o.closeReason ? (
              <Text size='sm' mb='sm'><Text span c='dimmed'>{'Motivo de cierre: '}</Text>{o.closeReason}</Text>
            ) : null}

            <SimpleGrid cols={{ base: 1, md: 2 }} mb='md'>
              <Card withBorder radius='md' p='md'>
                <Group gap={6} mb='xs'><IconFileInvoice size={16} /><Text fw={600} size='sm'>Orden</Text></Group>
                <Field label='Cliente (NIT)'>{o.cardCode}</Field>
                <Field label='Nombre'>{o.cardName}</Field>
                <Field label='Referencia'>{o.numAtCard}</Field>
                <Field label={'Fecha de contabilización'}>{o.docDate}</Field>
                <Field label='Fecha de entrega'>{o.dueDate}</Field>
                <Field label='Creado por'>{o.createdBy}</Field>
                {o.requestId ? (
                  <Field label={brandText('Solicitud SynerLink')}>
                    <Anchor size='sm' component={Link} href={`/process/request-general/view-request?id=${o.requestId}`}>#{o.requestId}</Anchor>
                  </Field>
                ) : null}
              </Card>
              <Card withBorder radius='md' p='md'>
                <Group gap={6} mb='xs'><IconTruckDelivery size={16} /><Text fw={600} size='sm'>{'Logística'}</Text></Group>
                <Field label='Punto de entrega'>{o.shipTo}</Field>
                <Field label='Destino'>{lg?.destination || o.address}</Field>
                <Field label='Ciudad'>{lg?.city}</Field>
                <Field label={'País'}>{lg?.country}</Field>
                <Field label={'Código postal'}>{lg?.zipCode}</Field>
                <Field label='Observaciones del paquete'>{lg?.pickRemark}</Field>
              </Card>
            </SimpleGrid>

            <RelationMap relations={detail.relations} warnings={detail.warnings} />

            <Group gap={6} mt='md' mb='xs'><IconPackage size={16} /><Text fw={600} size='sm'>{'Artículos'}</Text></Group>
            <ScrollArea type='auto'>
              <Table withTableBorder striped verticalSpacing={4} style={{ minWidth: 980 }}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>#</Table.Th><Table.Th>{'Número de artículo'}</Table.Th><Table.Th>{'Descripción del artículo'}</Table.Th>
                    <Table.Th style={{ textAlign: 'right' }}>{'Cantidad solicitada'}</Table.Th>
                    <Table.Th style={{ textAlign: 'right' }}>{'Cantidad en la orden'}</Table.Th>
                    <Table.Th style={{ textAlign: 'right' }}>Pendiente</Table.Th>
                    <Table.Th>{'Moneda'}</Table.Th><Table.Th style={{ textAlign: 'right' }}>Precio</Table.Th>
                    <Table.Th style={{ textAlign: 'right' }}>Total</Table.Th><Table.Th>{'Almacén'}</Table.Th><Table.Th>{'Línea'}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {detail.lines.map((l, i) => (
                    <Table.Tr key={i}>
                      <Table.Td>{i + 1}</Table.Td><Table.Td>{l.itemCode}</Table.Td><Table.Td>{l.description}</Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{qty(l.requested)}</Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{qty(l.quantity)}</Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}><Text size='sm' c={l.open > 0 ? 'orange' : 'dimmed'}>{qty(l.open)}</Text></Table.Td>
                      <Table.Td>{l.currency || o.currency}</Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{money(l.price)}</Table.Td>
                      <Table.Td style={{ textAlign: 'right' }}>{money(l.total)}</Table.Td>
                      <Table.Td>{l.warehouse}</Table.Td>
                      <Table.Td><Badge size='xs' variant='light' color={l.status === 'Abierta' ? 'blue' : 'gray'}>{l.status}</Badge></Table.Td>
                    </Table.Tr>
                  ))}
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
              <div style={{ textAlign: 'right' }}>
                <Text size='xs' c='dimmed'>{`IVA ${money(o.vat)}`}</Text>
                <Text fz={22} fw={700}>{`TOTAL: ${o.currency || 'COP'} ${Math.round(o.total).toLocaleString('es-CO')}`}</Text>
              </div>
              <Button variant='default' onClick={onClose}>Cerrar</Button>
            </Group>
          </>
        )}
      </Modal>
      {o && (
        <SalesOrderCloseModal
          opened={closing} onClose={() => setClosing(false)} companyId={companyId} docEntry={o.docEntry} docNum={o.docNum}
          onClosed={() => { setClosing(false); onClose(); onChanged(); }}
        />
      )}
    </>
  );
}
