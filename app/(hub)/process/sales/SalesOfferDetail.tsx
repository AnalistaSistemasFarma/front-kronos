'use client';

import React, { useEffect, useState } from 'react';
import { ActionIcon, Alert, Badge, Button, Card, Group, Modal, ScrollArea, Select, Table, Text, Textarea, Tooltip } from '@mantine/core';
import { IconArrowBackUp, IconChevronDown, IconChevronRight, IconCalendar, IconCash, IconFileInvoice, IconFileText, IconMapPin, IconMessage, IconPaperclip, IconPencil, IconSend, IconUser, IconX } from '@tabler/icons-react';
import SalesInlineForm from './SalesInlineForm';
import { STATE_LABELS } from '../../../../lib/sales/states';
import SalesCreditPanel from './SalesCreditPanel';
import RelationMap, { type RelDoc } from './RelationMap';
import SalesDocumentChain from './SalesDocumentChain';
import { TransportBadge, TransportSummary, useItemTransport } from './TransportBadge';
import { CUSTOMER_DOC_LABEL } from '../../../../lib/sales/customerOrders';
import { priceChangePct, type ItemPriceHistory } from '../../../../lib/sales/priceHistory';
import { formatWholePesos } from '../../../../lib/sales/displayMoney';
import { relationColumns, saleTitle } from '../../../../lib/sales/directOrder';

/**
 * Bloque «Oferta de venta en SAP» dentro del detalle de la solicitud: datos del borrador,
 * líneas y el MAPA DE RELACIONES (cotización → borrador → pedido → entregas → facturas),
 * como el mapa de relaciones de SAP y la trazabilidad de SAPSEND. Solo lectura. No muestra
 * nada si la solicitud no es de ventas.
 */

interface Sale {
  companyId: number;
  docEntry: number;
  flowStatus: string;
  flowError: string | null;
  /** The request created the order directly (no quotation): the map starts at the order. */
  directOrder?: boolean;
  orderDocNum?: number | null;
  draft: Record<string, unknown> & { DocumentLines: Record<string, unknown>[] };
  relations: RelDoc[];
  /** Annexes of the offer in SAP Attachments2. */
  attachments?: { line: number; name: string; date: string | null }[];
  warnings: string[];
  sapErrors?: { task: string; error: string }[];
}

/** Display only: whole pesos; the unrounded value is still used for calculations and SAP. */
const money = formatWholePesos;
const qty = (v: unknown) => (v == null ? '' : Number(v).toLocaleString('es-CO', { maximumFractionDigits: 2 }));
const day = (v: unknown) => (v ? String(v).slice(0, 10) : '');
/** Etiqueta de un dato de la oferta con su ícono. */
function Label({ icon: Icon, children }: { icon: React.ComponentType<{ size?: number }>; children: React.ReactNode }) {
  return (
    <Group gap={4} wrap='nowrap' c='dimmed'>
      <Icon size={14} />
      <Text size='xs' c='dimmed'>{children}</Text>
    </Group>
  );
}

const FLOW: Record<string, { label: string; color: string }> = {
  borrador: { label: 'En borrador (sin enviar)', color: 'gray' },
  pending: { label: 'En el flujo', color: 'yellow' },
  approved: { label: 'Pedido creado', color: 'green' },
  rejected: { label: 'Rechazada', color: 'orange' },
  publish_error: { label: 'Error al crear el pedido', color: 'red' },
  reject_error: { label: 'Error al aplicar el rechazo', color: 'red' },
  cancelled: { label: 'Cancelada', color: 'gray' },
};

export default function SalesOfferDetail({ requestId, onLoaded, mb }: { requestId: number | string | null | undefined; onLoaded?: (isSale: boolean) => void; mb?: string }) {
  const [sale, setSale] = useState<Sale | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [reload, setReload] = useState(0);
  /** Editar la oferta en borrador dentro de la solicitud (cotización y borrador a la vez). */
  const [editing, setEditing] = useState(false);
  /** Cancelar la oferta con motivo (como SAPSEND). */
  const [cancelOpen, setCancelOpen] = useState(false);
  const [motivos, setMotivos] = useState<{ value: string; label: string }[]>([]);
  const [motivo, setMotivo] = useState<string | null>(null);
  const [comentario, setComentario] = useState('');
  const [acting, setActing] = useState(false);

  /** Retomar (devuelta/negada → borrador) o cancelar la oferta. */
  const rejection = async (accion: 'retomar' | 'cancelar') => {
    if (accion === 'retomar' && !window.confirm('¿Retomar la oferta? Vuelve a borrador con una solicitud nueva para corregirla y enviarla otra vez a pedido.')) return;
    setActing(true);
    try {
      const r = await fetch('/api/sales/rejection', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, accion, motivo, comentario }) });
      const x = await r.json().catch(() => ({}));
      if (!r.ok) {
        window.alert(x.error || 'No se pudo completar la acción');
        return;
      }
      setCancelOpen(false);
      if (accion === 'retomar' && x.idRequest) {
        window.location.href = `/process/request-general/view-request?id=${x.idRequest}`;
        return;
      }
      window.alert(x.detalle || 'Listo');
      setReload((n) => n + 1);
    } finally {
      setActing(false);
    }
  };
  const openCancel = async () => {
    setMotivo(null);
    setComentario('');
    setCancelOpen(true);
    if (!motivos.length) {
      const r = await fetch('/api/sales/rejection').then((x) => x.json()).catch(() => ({}));
      setMotivos(r.motivos ?? []);
    }
  };

  useEffect(() => {
    if (!requestId) return;
    let cancelled = false;
    fetch(`/api/sales/by-request?requestId=${requestId}`, { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (!r.ok) throw new Error(d.error || 'No se pudo consultar la oferta en SAP');
        setSale(d.sale ?? null);
        onLoaded?.(Boolean(d.sale));
      })
      .catch((e) => !cancelled && setError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [requestId, reload]);

  const transport = useItemTransport(sale?.companyId ?? 0, sale?.draft?.DocumentLines?.map((l) => String(l.ItemCode ?? '')) ?? []);
  // Customer price history per item (invoices and orders, 12 months): the approver sees the previous prices per line.
  const [history, setHistory] = useState<{ months: number; items: Record<string, ItemPriceHistory> } | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [openLine, setOpenLine] = useState<number | null>(null);
  useEffect(() => {
    if (!requestId || !sale) return;
    let cancelled = false;
    setHistoryError(null);
    fetch(`/api/sales/price-history?requestId=${requestId}`, { cache: 'no-store' })
      .then(async (r) => {
        const x = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (!r.ok) throw new Error(x.error || 'No se pudo leer el historial de precios del cliente');
        setHistory({ months: Number(x.months ?? 12), items: x.items ?? {} });
      })
      .catch((e) => !cancelled && setHistoryError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [requestId, sale]);

  if (error) return <Alert color='yellow' title='Documentos de venta en SAP' mb={mb}>{error}</Alert>;
  // Mientras carga no se muestra nada: la mayoría de las solicitudes no son de ventas.
  if (sale === undefined) return null;
  if (sale === null) return null;

  const d = sale.draft;
  const flow = FLOW[sale.flowStatus];

  return (
    <Card withBorder radius='md' p='md' mb={mb} shadow='sm'>
      <Group justify='space-between' mb='sm' wrap='wrap'>
        <Group gap={8}>
          <IconFileInvoice size={20} />
          <Text fw={700}>{saleTitle(Boolean(sale.directOrder), String(d.DocNum ?? sale.docEntry), sale.orderDocNum ?? null)}</Text>
        </Group>
        <Group gap={6}>
          {d.U_SEND_State != null && <Badge variant='light'>{(STATE_LABELS as Record<string, string>)[String(d.U_SEND_State)] ?? String(d.U_SEND_State)}</Badge>}
          {flow && <Badge color={flow.color}>{flow.label}</Badge>}
        </Group>
      </Group>
      {sale.flowError && <Alert color='red' mb='sm'>{sale.flowError}</Alert>}
      {sale.flowStatus === 'rejected' && ['NAP', 'NADC', 'NADA'].includes(String(d.U_SEND_State ?? '')) && d.DocumentStatus !== 'bost_Close' && (
        <Alert color='orange' mb='sm' title={String(d.U_SEND_State) === 'NAP' ? 'Precio devuelto a corregir' : 'Extracupo no autorizado'}>
          <Text size='sm'>
            Como en SAPSEND, puede retomar la oferta: vuelve a borrador con una solicitud nueva para corregirla (precios, cantidades, artículos) y
            enviarla otra vez a pedido. O cancelarla con su motivo.
          </Text>
          <Group mt='xs' gap='xs'>
            <Button size='xs' leftSection={<IconArrowBackUp size={14} />} loading={acting} onClick={() => rejection('retomar')}>Retomar y corregir</Button>
            <Button size='xs' variant='light' color='red' leftSection={<IconX size={14} />} disabled={acting} onClick={openCancel}>Cancelar oferta</Button>
          </Group>
        </Alert>
      )}
      <Modal opened={cancelOpen} onClose={() => setCancelOpen(false)} title={<Text fw={700}>Cancelar oferta de venta</Text>} zIndex={1300}>
        <Select label='Motivo' placeholder='Elija el motivo' data={motivos} value={motivo} onChange={setMotivo} required comboboxProps={{ zIndex: 1400 }} />
        <Textarea mt='sm' label='Comentario (opcional)' maxLength={150} value={comentario} onChange={(e) => setComentario(e.currentTarget.value)} />
        <Text size='xs' c='dimmed' mt='xs'>Se cancela la cotización y se cierra el borrador en SAP, y la solicitud queda cancelada.</Text>
        <Group justify='flex-end' mt='md'>
          <Button color='red' disabled={!motivo} loading={acting} onClick={() => rejection('cancelar')}>Cancelar oferta</Button>
        </Group>
      </Modal>
      {sale.flowStatus === 'borrador' && (
        <Alert color='gray' mb='sm' title='Oferta en borrador'>
          <Text size='sm'>
            La cotización y el borrador están en SAP en estado B, como en SAPSEND. Puede editarla aquí (los cambios se aplican a los dos
            documentos a la vez) y, cuando esté lista, envíela a pedido: entra al flujo de venta (precio, cupo, autorizaciones y pedido).
          </Text>
          <Group mt='xs' gap='xs'>
            <Button size='xs' variant='light' leftSection={<IconPencil size={14} />} onClick={() => setEditing(true)}>
              Editar oferta
            </Button>
            <Button size='xs' leftSection={<IconSend size={14} />} loading={retrying}
              onClick={async () => {
                if (!window.confirm('¿Enviar la oferta a pedido? Entra al flujo de venta: se revisa precio y cupo; si no requiere autorización se crea el pedido en SAP; si la requiere, pasa a Autorizaciones.')) return;
                setRetrying(true);
                try {
                  const r = await fetch('/api/sales/drafts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId: sale.companyId, docEntry: sale.docEntry, accion: 'enviar' }) });
                  const x = await r.json().catch(() => ({}));
                  if (!r.ok) window.alert(x.error || 'No se pudo enviar la oferta');
                } finally {
                  setRetrying(false);
                  setReload((n) => n + 1);
                }
              }}>
              Enviar a pedido
            </Button>
            <Button size='xs' variant='subtle' color='red' leftSection={<IconX size={14} />} disabled={retrying || acting} onClick={openCancel}>
              Cancelar oferta
            </Button>
          </Group>
          <Modal opened={editing} onClose={() => setEditing(false)} fullScreen title={<Text fw={700}>Editar oferta · borrador #{String(d.DocNum ?? sale.docEntry)}</Text>}>
            {editing && (
              <SalesInlineForm
                companyId={String(sale.companyId)}
                editDocEntry={sale.docEntry}
                onDone={({ ok, message }) => {
                  if (ok) window.alert(message);
                  setEditing(false);
                  setReload((n) => n + 1);
                }}
              />
            )}
          </Modal>
        </Alert>
      )}
      {sale.sapErrors && sale.sapErrors.length > 0 && (
        <Alert color='red' mb='sm' title='Una tarea en SAP quedó en error'>
          {sale.sapErrors.map((e) => (
            <Text key={e.task} size='sm'><b>{e.task}:</b> {e.error}</Text>
          ))}
          <Button mt='xs' size='xs' color='red' variant='light' loading={retrying}
            onClick={async () => {
              setRetrying(true);
              try {
                await fetch('/api/sales/retry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId }) });
              } finally {
                setRetrying(false);
                setReload((n) => n + 1);
              }
            }}>
            Reintentar
          </Button>
        </Alert>
      )}

      <Group gap='xl' mb='md' wrap='wrap'>
        <div><Label icon={IconUser}>Cliente</Label><Text size='sm' fw={600}>{String(d.CardName ?? '')}</Text><Text size='xs'>{String(d.CardCode ?? '')}</Text></div>
        <div><Label icon={IconMapPin}>Punto de entrega</Label><Text size='sm'>{String(d.ShipToCode ?? '—')}</Text>{d.Address2 ? <Text size='xs' c='dimmed' style={{ whiteSpace: 'pre-line', maxWidth: 280 }}>{String(d.Address2)}</Text> : null}</div>
        <div><Label icon={IconFileText}>OC del cliente</Label><Text size='sm'>{String(d.NumAtCard ?? '—')}</Text></div>
        <div><Label icon={IconCalendar}>Fecha / entrega</Label><Text size='sm'>{day(d.DocDate)} · {day(d.DocDueDate)}</Text></div>
        <div><Label icon={IconCash}>Total</Label><Text size='sm' fw={700}>{money(d.DocTotal)}</Text><Text size='xs' c='dimmed'>IVA {money(d.VatSum)}</Text></div>
      </Group>
      {(d.Comments || d.U_SEND_InterComments || d.PickRemark) ? (
        <Group gap='xl' mb='md' wrap='wrap' align='flex-start'>
          {d.Comments ? <div style={{ maxWidth: 360 }}><Label icon={IconMessage}>{'Comentario para el cliente'}</Label><Text size='sm' style={{ whiteSpace: 'pre-line' }}>{String(d.Comments)}</Text></div> : null}
          {d.U_SEND_InterComments ? <div style={{ maxWidth: 360 }}><Label icon={IconMessage}>{'Comentario interno (bodega)'}</Label><Text size='sm' style={{ whiteSpace: 'pre-line' }}>{String(d.U_SEND_InterComments)}</Text></div> : null}
          {d.PickRemark ? <div style={{ maxWidth: 360 }}><Label icon={IconMessage}>{'Observaciones de empaque'}</Label><Text size='sm' style={{ whiteSpace: 'pre-line' }}>{String(d.PickRemark)}</Text></div> : null}
        </Group>
      ) : null}
      {sale.attachments && sale.attachments.length > 0 ? (
        <div style={{ marginBottom: 16 }}>
          <Label icon={IconPaperclip}>Anexos</Label>
          <Group gap={6} mt={4}>
            {sale.attachments.map((a) => (
              <Badge key={a.line} variant='light' color='gray' component='a' href={`/api/sales/attachments/file?requestId=${requestId}&line=${a.line}`} target='_blank' style={{ cursor: 'pointer', textTransform: 'none' }}>
                {a.name}
              </Badge>
            ))}
          </Group>
        </div>
      ) : null}

      {/* Decisión de cartera: cupo, % de extracupo y cartera por edades del cliente. Solo en las dos
          autorizaciones de cupo (AE dirección comercial y AEDA dirección administrativa); en borrador,
          en precios o ya resuelta no aplica. */}
      {requestId && sale.flowStatus === 'pending' && ['AE', 'AEDA'].includes(String(d.U_SEND_State ?? '')) ? <div style={{ marginBottom: 16 }}><SalesCreditPanel requestId={requestId} /></div> : null}

      <RelationMap relations={sale.relations} warnings={sale.warnings} columns={relationColumns(Boolean(sale.directOrder), sale.relations)} />
      {requestId && sale.flowStatus !== 'borrador' ? <SalesDocumentChain requestId={Number(requestId)} /> : null}

      {transport.enabled && (
        <div style={{ marginBottom: 8 }}>
          <TransportSummary types={d.DocumentLines.map((l) => transport.items[String(l.ItemCode ?? '').trim()]?.transport)} />
        </div>
      )}

      <ScrollArea type='auto'>
        <Table withTableBorder striped verticalSpacing={4} style={{ minWidth: 760 }}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>#</Table.Th><Table.Th>Artículo</Table.Th><Table.Th>Descripción</Table.Th>{transport.enabled && <Table.Th>Transporte</Table.Th>}<Table.Th>Bodega</Table.Th>
              <Table.Th style={{ textAlign: 'right' }}>Cantidad</Table.Th><Table.Th style={{ textAlign: 'right' }}>Precio lista</Table.Th>
              <Table.Th style={{ textAlign: 'right' }}>Precio</Table.Th><Table.Th style={{ textAlign: 'right' }}>Total</Table.Th>
              {requestId ? <Table.Th style={{ minWidth: 190 }}>{`Ventas anteriores al cliente (${history?.months ?? 12} meses)`}</Table.Th> : null}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {d.DocumentLines.map((l, i) => {
              const h = history?.items[String(l.ItemCode ?? '')];
              const pct = h ? priceChangePct(Number(l.UnitPrice ?? 0), h.lastPrice) : null;
              const differsFromList = l.U_SEND_PriceLP == null || Number(l.U_SEND_PriceLP) !== Number(l.UnitPrice);
              return (
              <React.Fragment key={i}>
              <Table.Tr style={differsFromList ? { background: 'var(--mantine-color-orange-light)' } : undefined}>
                <Table.Td>{i + 1}</Table.Td><Table.Td>{String(l.ItemCode ?? '')}</Table.Td><Table.Td>{String(l.ItemDescription ?? '')}</Table.Td>
                {transport.enabled && <Table.Td><TransportBadge info={transport.items[String(l.ItemCode ?? '').trim()]} /></Table.Td>}
                <Table.Td>{String(l.WarehouseCode ?? '')}</Table.Td><Table.Td style={{ textAlign: 'right' }}>{qty(l.Quantity)}</Table.Td>
                <Table.Td style={{ textAlign: 'right' }}>{money(l.U_SEND_PriceLP)}</Table.Td><Table.Td style={{ textAlign: 'right' }}>{money(l.UnitPrice)}</Table.Td>
                <Table.Td style={{ textAlign: 'right' }}>{money(l.LineTotal)}</Table.Td>
                {requestId ? (
                  <Table.Td>
                    {!history && !historyError ? <Text size='xs' c='dimmed'>Cargando…</Text> : null}
                    {historyError && i === 0 ? <Text size='xs' c='red'>{historyError}</Text> : null}
                    {h && h.lastPrice == null ? <Text size='xs' c='dimmed'>Sin ventas anteriores</Text> : null}
                    {h && h.lastPrice != null ? (
                      <Group gap={4} wrap='nowrap'>
                        <ActionIcon size='sm' variant='subtle' aria-label={`Ver historial de la línea ${i + 1}`} onClick={() => setOpenLine(openLine === i ? null : i)}>
                          {openLine === i ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                        </ActionIcon>
                        <Tooltip label={`${h.count} documento(s); mínimo ${money(h.minPrice)}, máximo ${money(h.maxPrice)}`} withArrow>
                          <Text size='xs'>{`Últ. ${money(h.lastPrice)} · ${h.lastDate ?? ''}`}</Text>
                        </Tooltip>
                        {pct != null && pct !== 0 ? <Badge size='xs' variant='light' color={pct < 0 ? 'red' : 'teal'}>{`${pct > 0 ? '+' : ''}${pct.toLocaleString('es-CO')} %`}</Badge> : null}
                      </Group>
                    ) : null}
                  </Table.Td>
                ) : null}
              </Table.Tr>
              {openLine === i && h && h.lines.length > 0 ? (
                <Table.Tr>
                  <Table.Td colSpan={20} style={{ background: 'var(--mantine-color-default-hover)' }}>
                    <Text size='xs' fw={600} mb={4}>{`Ventas anteriores de ${String(l.ItemCode ?? '')} a este cliente (más recientes primero)`}</Text>
                    <Table withTableBorder verticalSpacing={2} fz='xs'>
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th>Fecha</Table.Th><Table.Th>Documento</Table.Th><Table.Th>OC del cliente</Table.Th>
                          <Table.Th style={{ textAlign: 'right' }}>Cantidad</Table.Th><Table.Th style={{ textAlign: 'right' }}>Precio</Table.Th>
                          <Table.Th style={{ textAlign: 'right' }}>{'Precio de esta oferta vs. ese'}</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {h.lines.map((x) => {
                          const p = priceChangePct(Number(l.UnitPrice ?? 0), x.unitPrice);
                          return (
                            <Table.Tr key={`${x.type}-${x.docEntry}-${x.unitPrice}`}>
                              <Table.Td>{x.docDate}</Table.Td>
                              <Table.Td>{`${CUSTOMER_DOC_LABEL[x.type]} ${x.docNum}`}</Table.Td>
                              <Table.Td>{x.numAtCard || '—'}</Table.Td>
                              <Table.Td style={{ textAlign: 'right' }}>{qty(x.quantity)}</Table.Td>
                              <Table.Td style={{ textAlign: 'right' }}>{money(x.unitPrice)}</Table.Td>
                              <Table.Td style={{ textAlign: 'right' }}>
                                {p == null ? '—' : <Text span size='xs' c={p < 0 ? 'red' : p > 0 ? 'teal' : undefined}>{`${p > 0 ? '+' : ''}${p.toLocaleString('es-CO')} %`}</Text>}
                              </Table.Td>
                            </Table.Tr>
                          );
                        })}
                      </Table.Tbody>
                    </Table>
                  </Table.Td>
                </Table.Tr>
              ) : null}
              </React.Fragment>
              );
            })}
          </Table.Tbody>
        </Table>
      </ScrollArea>
    </Card>
  );
}
