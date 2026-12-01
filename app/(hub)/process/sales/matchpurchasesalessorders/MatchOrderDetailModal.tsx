'use client';

import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Collapse,
  Divider,
  Grid,
  Group,
  Modal,
  SegmentedControl,
  Skeleton,
  Stack,
  Table,
  Text,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
  IconAlertCircle,
  IconArrowsLeftRight,
  IconBuilding,
  IconBuildingStore,
  IconCalendarEvent,
  IconFileInvoice,
  IconHash,
  IconMapPin,
  IconMessage,
  IconPaperclip,
  IconShoppingCart,
  IconTruck,
} from '@tabler/icons-react';
import CompanyLogo from '../../../../../components/ui/CompanyLogo';
import PurchaseOrderAttachmentsPanel from './PurchaseOrderAttachmentsPanel';
import { formatDate, formatMoney, formatNumber, sapText } from './format';
import type { MatchOrderDetail, MatchOrderRow, SapDocument } from './types';

interface Props {
  opened: boolean;
  onClose: () => void;
  order: MatchOrderRow | null;
}

type SapLine = Record<string, unknown>;
const linesOf = (doc: SapDocument): SapLine[] => (Array.isArray(doc.DocumentLines) ? (doc.DocumentLines as SapLine[]) : []);

function InfoItem({ icon, label, value }: { icon: React.ReactNode; label: string; value?: React.ReactNode }) {
  return (
    <>
      <Group gap={6} wrap='nowrap'>
        {icon}
        <Text size='xs' c='dimmed' fw={500}>
          {label}
        </Text>
      </Group>
      <Text size='sm' fw={600} component='div' style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
        {value || '—'}
      </Text>
    </>
  );
}

function SectionCard({
  title,
  icon,
  color,
  action,
  children,
}: {
  title: React.ReactNode;
  icon: React.ReactNode;
  color: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card withBorder radius='md' p='md'>
      <Group justify='space-between' mb='md' wrap='wrap' gap='xs'>
        <Group gap='xs' wrap='nowrap'>
          <ThemeIcon variant='light' color={color} radius='xl' size='md'>
            {icon}
          </ThemeIcon>
          <Text fw={700}>{title}</Text>
        </Group>
        {action}
      </Group>
      {children}
    </Card>
  );
}

function Partner({ doc }: { doc: SapDocument }) {
  return (
    <>
      {sapText(doc.CardName)}
      <Text size='xs' c='dimmed' fw={500}>
        NIT {sapText(doc.CardCode)}
      </Text>
    </>
  );
}

const icon = (Icon: typeof IconHash) => <Icon size={16} className='text-gray-400' />;

function LinesTable({
  headers,
  rows,
  minWidth,
}: {
  headers: { label: string; align?: 'right' }[];
  rows: React.ReactNode[][];
  minWidth: number;
}) {
  return (
    <Table.ScrollContainer minWidth={minWidth}>
      <Table striped withTableBorder verticalSpacing='xs' fz='sm'>
        <Table.Thead>
          <Table.Tr>
            {headers.map((h) => (
              <Table.Th key={h.label} style={{ textAlign: h.align ?? 'left', whiteSpace: 'nowrap' }}>
                {h.label}
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.length === 0 ? (
            <Table.Tr>
              <Table.Td colSpan={headers.length}>
                <Text size='sm' c='dimmed' ta='center'>
                  Sin líneas
                </Text>
              </Table.Td>
            </Table.Tr>
          ) : (
            rows.map((cells, i) => (
              <Table.Tr key={i}>
                {cells.map((cell, j) => (
                  <Table.Td key={j} style={{ textAlign: headers[j].align ?? 'left' }}>
                    {cell}
                  </Table.Td>
                ))}
              </Table.Tr>
            ))
          )}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

function TotalLine({ label, value }: { label: string; value: string }) {
  return (
    <Group justify='space-between' gap='xl'>
      <Text size='sm' c='dimmed' fw={500}>
        {label}
      </Text>
      <Text size='sm' fw={700}>
        {value}
      </Text>
    </Group>
  );
}

function PurchaseOrderSection({ po, supplierId }: { po: SapDocument; supplierId: number }) {
  const lines = linesOf(po);
  const attachmentEntry = Number(po.AttachmentEntry);
  const hasAttachments = Number.isInteger(attachmentEntry) && attachmentEntry > 0;
  const [showAttachments, setShowAttachments] = useState(false);
  return (
    <SectionCard
      title={`Orden de Compra #${sapText(po.DocNum)}`}
      icon={<IconShoppingCart size={16} />}
      color='blue'
      action={
        <Tooltip label='La orden de compra no tiene anexos' disabled={hasAttachments} withArrow>
          <Button
            size='xs'
            variant={showAttachments ? 'filled' : 'light'}
            color='blue'
            leftSection={<IconPaperclip size={14} />}
            disabled={!hasAttachments}
            onClick={() => setShowAttachments((v) => !v)}
          >
            {showAttachments ? 'Ocultar anexos' : 'Ver anexos'}
          </Button>
        </Tooltip>
      }
    >
      <Stack gap='md'>
        {hasAttachments ? (
          <Collapse in={showAttachments}>
            {showAttachments ? <PurchaseOrderAttachmentsPanel supplierId={supplierId} docEntry={Number(po.DocEntry)} /> : null}
          </Collapse>
        ) : null}
        <Grid>
          <Grid.Col span={{ base: 12, sm: 6 }}>
            <InfoItem icon={icon(IconBuildingStore)} label='Proveedor' value={<Partner doc={po} />} />
          </Grid.Col>
          <Grid.Col span={{ base: 12, sm: 6 }}>
            <InfoItem icon={icon(IconMapPin)} label='Dirección de entrega' value={sapText(po.Address)} />
          </Grid.Col>
          <Grid.Col span={{ base: 12, xs: 4 }}>
            <InfoItem icon={icon(IconCalendarEvent)} label='Fecha de contabilización' value={formatDate(po.DocDate)} />
          </Grid.Col>
          <Grid.Col span={{ base: 12, xs: 4 }}>
            <InfoItem icon={icon(IconCalendarEvent)} label='Fecha de entrega' value={formatDate(po.DocDueDate)} />
          </Grid.Col>
          <Grid.Col span={{ base: 12, xs: 4 }}>
            <InfoItem icon={icon(IconCalendarEvent)} label='Fecha de creación' value={formatDate(po.CreationDate)} />
          </Grid.Col>
        </Grid>

        <LinesTable
          minWidth={1100}
          headers={[
            { label: '#' },
            { label: 'Artículo' },
            { label: 'Descripción' },
            { label: 'Fecha' },
            { label: 'Cantidad', align: 'right' },
            { label: 'Precio', align: 'right' },
            { label: 'Descuento', align: 'right' },
            { label: 'IVA', align: 'right' },
            { label: 'Total línea', align: 'right' },
            { label: 'Destino' },
          ]}
          rows={lines.map((l) => {
            const cur = l.Currency ?? po.DocCurrency;
            return [
              Number(l.LineNum ?? 0) + 1,
              sapText(l.ItemCode),
              sapText(l.ItemDescription),
              formatDate(l.ShipDate),
              formatNumber(l.Quantity),
              formatMoney(l.UnitPrice, cur),
              `${formatNumber(l.DiscountPercent)} %`,
              formatMoney(l.AppliedTax, cur),
              formatMoney(l.GrossTotal, cur),
              sapText(l.U_Dest_compra),
            ];
          })}
        />

        <InfoItem icon={icon(IconMessage)} label='Comentarios' value={sapText(po.Comments)} />

        <Box ml='auto' miw={260}>
          <Stack gap={4}>
            <TotalLine label='Total COP' value={formatMoney(po.DocTotal, 'COP')} />
            <TotalLine label='Total USD' value={formatMoney(po.DocTotalSys, 'USD')} />
          </Stack>
        </Box>
      </Stack>
    </SectionCard>
  );
}

function SalesOrderSection({ so }: { so: SapDocument }) {
  const lines = linesOf(so);
  return (
    <SectionCard title={`Orden de Venta #${sapText(so.DocNum)}`} icon={<IconFileInvoice size={16} />} color='violet'>
      <Stack gap='md'>
        <Grid>
          <Grid.Col span={{ base: 12, sm: 6 }}>
            <InfoItem icon={icon(IconBuilding)} label='Cliente' value={<Partner doc={so} />} />
          </Grid.Col>
          <Grid.Col span={{ base: 12, sm: 6 }}>
            <InfoItem icon={icon(IconHash)} label='Referencia' value={sapText(so.NumAtCard)} />
          </Grid.Col>
          <Grid.Col span={{ base: 12, xs: 6 }}>
            <InfoItem icon={icon(IconCalendarEvent)} label='Fecha de contabilización' value={formatDate(so.DocDate)} />
          </Grid.Col>
          <Grid.Col span={{ base: 12, xs: 6 }}>
            <InfoItem
              icon={icon(IconCalendarEvent)}
              label='Fecha de creación'
              value={formatDate(so.CreationDate ?? so.DocDate)}
            />
          </Grid.Col>
        </Grid>

        <Box>
          <Group gap={6} mb='xs'>
            <IconTruck size={16} />
            <Text size='sm' fw={700}>
              Logística
            </Text>
          </Group>
          <Grid>
            <Grid.Col span={{ base: 12, sm: 8 }}>
              <InfoItem icon={icon(IconMapPin)} label='Destino' value={sapText(so.Address)} />
            </Grid.Col>
            <Grid.Col span={{ base: 12, sm: 4 }}>
              <InfoItem icon={icon(IconMapPin)} label='Ciudad' value={sapText(so.ShipToCode)} />
            </Grid.Col>
          </Grid>
        </Box>

        <LinesTable
          minWidth={760}
          headers={[
            { label: 'Número de artículo' },
            { label: 'Descripción del artículo' },
            { label: 'Cantidad solicitada', align: 'right' },
            { label: 'Moneda' },
            { label: 'Precio', align: 'right' },
            { label: 'Almacén' },
          ]}
          rows={lines.map((l) => [
            sapText(l.ItemCode),
            sapText(l.ItemDescription),
            formatNumber(l.Quantity),
            sapText(l.Currency),
            formatMoney(l.Price, l.Currency ?? so.DocCurrency),
            sapText(l.WarehouseCode),
          ])}
        />

        <Grid>
          <Grid.Col span={{ base: 12, sm: 6 }}>
            <InfoItem icon={icon(IconMessage)} label='Comentario interno' value={sapText(so.Comments)} />
          </Grid.Col>
          <Grid.Col span={{ base: 12, sm: 6 }}>
            <InfoItem icon={icon(IconMessage)} label='Comentario trámite' value={sapText(so.U_SEND_TraOrdCre)} />
          </Grid.Col>
        </Grid>

        <Box ml='auto' miw={260}>
          <TotalLine label='Total' value={formatMoney(so.DocTotal, so.DocCurrency)} />
        </Box>
      </Stack>
    </SectionCard>
  );
}

export default function MatchOrderDetailModal({ opened, onClose, order }: Props) {
  const isMobile = useMediaQuery('(max-width: 768px)');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<MatchOrderDetail | null>(null);
  const [salesIndex, setSalesIndex] = useState('0');

  useEffect(() => {
    if (!opened || !order) return;
    let cancelled = false;
    setDetail(null);
    setError(null);
    setSalesIndex('0');
    setLoading(true);

    const params = new URLSearchParams();
    params.append('supplier', String(order.supplier_company_id));
    if (order.client_company_id) params.append('client', String(order.client_company_id));
    if (order.purchase_order_id) params.append('purchase_order', order.purchase_order_id);
    for (const so of order.sales_orders) {
      if (so.DocNum != null) params.append('sales_order', String(so.DocNum));
    }

    (async () => {
      try {
        const response = await fetch(`/api/matchsalespurchases/detail?${params.toString()}`);
        const data = (await response.json().catch(() => ({}))) as Partial<MatchOrderDetail> & { error?: string };
        if (!response.ok) throw new Error(data.error || 'No se pudo cargar el detalle.');
        if (cancelled) return;
        setDetail({
          purchaseOrder: data.purchaseOrder ?? null,
          salesOrders: Array.isArray(data.salesOrders) ? data.salesOrders : [],
          warnings: Array.isArray(data.warnings) ? data.warnings : [],
        });
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'No se pudo cargar el detalle.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [opened, order]);

  const salesOrders = detail?.salesOrders ?? [];
  const currentSales = salesOrders[Number(salesIndex)] ?? salesOrders[0] ?? null;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      centered
      size='90rem'
      fullScreen={isMobile}
      title={
        <Group gap='xs' wrap='nowrap'>
          <ThemeIcon variant='light' color='indigo' radius='xl'>
            <IconArrowsLeftRight size={18} />
          </ThemeIcon>
          <Text fw={700}>
            Detalle del cruce{' '}
            {order
              ? [
                  order.purchase_order_id ? `OC #${order.purchase_order_id}` : null,
                  order.sales_order_id ? `OV #${order.sales_order_id}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : ''}
          </Text>
        </Group>
      }
    >
      <Box mih={120}>
        <Stack gap='md'>
          <Grid>
            <Grid.Col span={{ base: 12, sm: 6 }}>
              <InfoItem
                icon={icon(IconBuildingStore)}
                label='Empresa Proveedor'
                value={
                  order ? (
                    <Group gap={8} wrap='nowrap' component='span'>
                      <CompanyLogo name={order.client_company} height={20} />
                      {order.client_company}
                    </Group>
                  ) : null
                }
              />
            </Grid.Col>
            <Grid.Col span={{ base: 12, sm: 6 }}>
              <InfoItem
                icon={icon(IconBuilding)}
                label='Empresa Cliente'
                value={
                  order ? (
                    <Group gap={8} wrap='nowrap' component='span'>
                      <CompanyLogo name={order.supplier_company} height={20} />
                      {order.supplier_company}
                    </Group>
                  ) : null
                }
              />
            </Grid.Col>
          </Grid>

          {order ? (
            <Group gap='xs'>
              <Badge variant='light' color='blue'>
                {order.purchase_order_status ? `OC ${order.purchase_order_status}` : 'OC externa'}
              </Badge>
              <Badge variant='light' color='violet'>
                {order.sales_order_status
                  ? `OV ${order.sales_order_status}${order.sales_orders_count > 1 ? ` (+${order.sales_orders_count - 1})` : ''}`
                  : order.sales_lookup_failed
                    ? 'OV no disponible'
                    : 'Sin OV'}
              </Badge>
            </Group>
          ) : null}

          <Divider />

          {error ? (
            <Alert color='red' icon={<IconAlertCircle size={16} />} title='Error'>
              {error}
            </Alert>
          ) : null}

          {detail?.warnings.length ? (
            <Alert color='yellow' icon={<IconAlertCircle size={16} />}>
              <Stack gap={4}>
                {detail.warnings.map((w) => (
                  <Text key={w} size='sm'>
                    {w}
                  </Text>
                ))}
              </Stack>
            </Alert>
          ) : null}

          {loading ? (
            <Stack gap='md' aria-busy aria-label='Cargando detalle del cruce'>
              <Skeleton height={260} radius='md' />
              <Skeleton height={220} radius='md' />
            </Stack>
          ) : detail ? (
            <Stack gap='md'>
              {detail.purchaseOrder ? (
                <PurchaseOrderSection po={detail.purchaseOrder} supplierId={order?.supplier_company_id ?? 0} />
              ) : order?.external_customer ? (
                <SectionCard title='Orden de Compra' icon={<IconShoppingCart size={16} />} color='blue'>
                  <Text size='sm' c='dimmed'>
                    {order.supplier_company} es un cliente externo: su orden de compra está en su propio sistema,
                    no en un SAP de Kronos. La referencia que envió va en el campo «Referencia» de la orden de venta.
                  </Text>
                </SectionCard>
              ) : (
                <Text size='sm' c='dimmed'>
                  No se encontró la orden de compra en SAP.
                </Text>
              )}

              {salesOrders.length > 1 ? (
                <SegmentedControl
                  value={salesIndex}
                  onChange={setSalesIndex}
                  data={salesOrders.map((so, i) => ({ value: String(i), label: `OV #${sapText(so.DocNum)}` }))}
                />
              ) : null}

              {currentSales ? (
                <SalesOrderSection so={currentSales} />
              ) : (
                <SectionCard title='Orden de Venta' icon={<IconFileInvoice size={16} />} color='violet'>
                  <Text size='sm' c='dimmed'>
                    {order?.sales_lookup_failed
                      ? 'No se pudo consultar el SAP de la empresa cliente.'
                      : 'Esta orden de compra no tiene orden de venta creada.'}
                  </Text>
                </SectionCard>
              )}
            </Stack>
          ) : null}
        </Stack>
      </Box>
    </Modal>
  );
}
