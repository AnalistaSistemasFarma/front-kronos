'use client';

import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  FileInput,
  Grid,
  Group,
  Loader,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  SimpleGrid,
  Stack,
  Stepper,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import {
  IconArrowLeft,
  IconBuildingStore,
  IconCalendar,
  IconEdit,
  IconFileInvoice,
  IconFileTypePdf,
  IconHash,
  IconSend,
  IconShoppingCart,
  IconSitemap,
} from '@tabler/icons-react';
import toast from 'react-hot-toast';
import CompanyLogo from '../../../../components/ui/CompanyLogo';
import InvoiceDetailModal, { type InvoiceDetailTarget } from './InvoiceDetailModal';
import { InvoiceAuthorizerField, InvoiceRecipients, useInvoiceAuthorizers } from './InvoiceDepartmentField';
import { quantityError as quantityLimitError } from '../../../../lib/invoices/orderQuantity';

export interface OrderInvoiceTarget {
  companyId: number;
  docEntry: number;
}

type OrderLine = {
  LineNum: number;
  ItemCode?: string;
  ItemDescription?: string;
  RequiredDate?: string | null;
  Quantity?: number;
  RemainingOpenQuantity?: number;
  PendingInvoiceQuantity?: number;
  AvailableQuantity?: number;
  LineStatus?: string;
  TaxCode?: string | null;
  TaxTotal?: number;
  UnitPrice?: number;
  Price?: number;
  Currency?: string | null;
  LineTotal?: number;
  CostingCode?: string | null;
  U_Dest_compra?: string | null; // english-check-ignore: SAP field name
  AccountCode?: string | null;
  U_version?: string | null;
};

type PurchaseOrder = {
  DocEntry: number;
  DocNum: number;
  CardCode?: string;
  CardName?: string;
  DocDate?: string | null;
  DocDueDate?: string | null;
  CreationDate?: string | null;
  RequriedDate?: string | null;
  Comments?: string | null;
  DocCurrency?: string | null;
  DocRate?: number | null;
  U_SEND_UserName?: string | null;
  U_SEND_UserEmail?: string | null;
  U_SEND_Dep?: string | number | null;
  companyName: string;
  departmentName?: string | null;
  department?: { source: 'synerlink' | 'sapsend'; id: number; name: string | null } | null;
  authorizers?: { id: string; name: string; email: string }[];
  assignee?: { name: string | null; isCreator: boolean; status: 'none' | 'can-authorize' | 'without-permission' };
  hasOpenInvoice?: boolean;
  relatedInvoices?: RelatedInvoice[];
  relatedInvoicesError?: boolean;
  DocumentLines?: OrderLine[];
};

function maxQuantity(line: OrderLine): number {
  return line.AvailableQuantity != null ? line.AvailableQuantity : Number(line.RemainingOpenQuantity ?? 0) || 0;
}

function lineLimitError(line: OrderLine, requested: number): string | null {
  if (line.AvailableQuantity == null) return null;
  return quantityLimitError(
    line.LineNum,
    Number(line.RemainingOpenQuantity ?? 0) || 0,
    Number(line.PendingInvoiceQuantity ?? 0) || 0,
    requested
  );
}

type RelatedInvoice = {
  DocEntry: number;
  CardName?: string;
  NumAtCard?: string | null;
  U_SEND_UserName?: string | null;
  U_SEND_State?: string | null;
  CreationDate?: string | null;
  DocDate?: string | null;
  Comments?: string | null;
  DocTotal?: number | null;
  DocCurrency?: string | null;
};

const STATES: Record<string, { label: string; color: string }> = {
  none: { label: 'Por adjuntar factura', color: 'gray' },
  B: { label: 'Por enviar a aprobar', color: 'violet' },
  LA: { label: 'Pendiente de autorización', color: 'yellow' },
  A: { label: 'Autorizada', color: 'green' },
  NAD: { label: 'No autorizada', color: 'red' },
};

function stateOf(raw: unknown) {
  const key = raw == null || String(raw).trim() === '' ? 'none' : String(raw).trim();
  return STATES[key] ?? { label: key, color: 'gray' };
}

const COMMENTS_MAX = 199;

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const amount = (v: unknown, digits = 2) => num(v).toLocaleString('es-CO', { maximumFractionDigits: digits });
const day = (v: unknown) => (v ? String(v).slice(0, 10) : '');
const isClosed = (l: OrderLine) => l.LineStatus === 'bost_Close';
const isPdf = (f: File) => f.name.toLowerCase().endsWith('.pdf');

function lineAmounts(line: OrderLine, quantity: number) {
  const ordered = num(line.Quantity);
  const ratio = ordered > 0 ? quantity / ordered : 0;
  const subtotal = num(line.LineTotal) * ratio;
  const tax = num(line.TaxTotal) * ratio;
  return { subtotal, tax, total: subtotal + tax };
}

function Field({ icon: Icon, label, children }: { icon: ComponentType<{ size?: number }>; label: string; children: ReactNode }) {
  return (
    <div style={{ minWidth: 0 }}>
      <Group gap={4} wrap='nowrap' c='dimmed'>
        <Icon size={14} />
        <Text size='xs' c='dimmed'>
          {label}
        </Text>
      </Group>
      <Text size='sm' fw={500} style={{ overflowWrap: 'anywhere' }}>
        {children || '—'}
      </Text>
    </div>
  );
}

function TotalRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Group justify='space-between' gap='xl'>
      <Text size='sm' fw={700} tt='uppercase'>
        {label}
      </Text>
      <Text size={strong ? 'md' : 'sm'} fw={strong ? 700 : 500}>
        {value}
      </Text>
    </Group>
  );
}

function AssigneeNotice({ assignee }: { assignee: PurchaseOrder['assignee'] }) {
  if (!assignee) return null;
  if (assignee.status === 'none') {
    return (
      <Alert color='yellow' title='La orden no tiene dueño'>
        La factura queda sin una persona asignada. La tendrá que autorizar alguien del departamento que tenga el permiso.
      </Alert>
    );
  }
  return (
    <Stack gap='xs'>
      <Text size='sm'>
        La factura queda asignada a <b>{assignee.name ?? 'el dueño de la orden'}</b>, dueño de la orden de compra.
      </Text>
      {assignee.isCreator ? (
        <Alert color='yellow' title='La orden es tuya'>
          No puedes autorizar una factura que tú creas. La tendrá que autorizar otra persona del departamento que tenga el
          permiso, o puedes modificar el asignado.
        </Alert>
      ) : assignee.status === 'without-permission' ? (
        <Alert color='yellow' title='Esta persona no tiene autorización directa de facturas'>
          La tendrá que autorizar alguien de su departamento que tenga el permiso.
        </Alert>
      ) : null}
    </Stack>
  );
}

function RelatedInvoicesModal({
  opened,
  invoices,
  failed,
  onClose,
  onOpen,
}: {
  opened: boolean;
  invoices: RelatedInvoice[];
  failed: boolean;
  onClose: () => void;
  onOpen: (docEntry: number) => void;
}) {
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size='60rem'
      radius='md'
      zIndex={400}
      title={
        <Group gap='sm'>
          <IconFileInvoice size={22} />
          <Title order={3}>Facturas relacionadas</Title>
        </Group>
      }
    >
      <ScrollArea type='auto'>
        <Table striped highlightOnHover verticalSpacing='xs' miw={760}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th w={100}>Documento</Table.Th>
              <Table.Th w={130}>Factura</Table.Th>
              <Table.Th w={190}>Estado</Table.Th>
              <Table.Th>Asignada a</Table.Th>
              <Table.Th w={100}>Fecha</Table.Th>
              <Table.Th>Comentarios</Table.Th>
              <Table.Th w={130} ta='right'>
                Total
              </Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {invoices.map((inv) => {
              const state = stateOf(inv.U_SEND_State);
              return (
                <Table.Tr key={inv.DocEntry} style={{ cursor: 'pointer' }} onClick={() => onOpen(inv.DocEntry)}>
                  <Table.Td fw={600}>{inv.DocEntry}</Table.Td>
                  <Table.Td>{inv.NumAtCard || '—'}</Table.Td>
                  <Table.Td>
                    <Badge color={state.color} variant='light' styles={{ root: { textTransform: 'none' } }}>
                      {state.label}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Text size='sm' lineClamp={1}>
                      {inv.U_SEND_UserName || '—'}
                    </Text>
                  </Table.Td>
                  <Table.Td>{day(inv.CreationDate ?? inv.DocDate)}</Table.Td>
                  <Table.Td>
                    <Text size='sm' lineClamp={2} title={inv.Comments ?? undefined}>
                      {inv.Comments}
                    </Text>
                  </Table.Td>
                  <Table.Td ta='right' style={{ whiteSpace: 'nowrap' }}>
                    {inv.DocCurrency ? `${inv.DocCurrency} ` : ''}
                    {amount(inv.DocTotal, 0)}
                  </Table.Td>
                </Table.Tr>
              );
            })}
            {invoices.length === 0 && (
              <Table.Tr>
                <Table.Td colSpan={7}>
                  <Text c='dimmed' ta='center' py='lg'>
                    {failed ? 'No se pudo consultar si la orden ya tiene facturas.' : 'Esta orden todavía no tiene facturas.'}
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
          </Table.Tbody>
        </Table>
      </ScrollArea>
    </Modal>
  );
}

interface Props {
  target: OrderInvoiceTarget | null;
  onClose: () => void;
  onCreated: (docEntry: number) => void;
}

export default function OrderInvoiceModal({ target, onClose, onCreated }: Props) {
  const [order, setOrder] = useState<PurchaseOrder | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Map<number, number | null>>(new Map());
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [comments, setComments] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [relatedOpened, setRelatedOpened] = useState(false);
  const [relatedTarget, setRelatedTarget] = useState<InvoiceDetailTarget | null>(null);
  const [changingAssignee, setChangingAssignee] = useState(false);

  const companyId = target?.companyId;
  const docEntry = target?.docEntry;

  // An order created directly in SAP has no department: somebody has to be chosen.
  const choosing = order != null && (changingAssignee || !order.department);
  const choice = useInvoiceAuthorizers(companyId ?? null, choosing);

  useEffect(() => {
    setOrder(null);
    setSelected(new Map());
    setInvoiceNumber('');
    setComments('');
    setFiles([]);
    setStep(0);
    setSubmitError(null);
    setError(null);
    setRelatedOpened(false);
    setRelatedTarget(null);
    setChangingAssignee(false);
    if (companyId == null || docEntry == null) return;

    let cancelled = false;
    setLoading(true);
    fetch(`/api/invoices/orders?companyId=${companyId}&docEntry=${docEntry}`, { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'No se pudo cargar la orden de compra');
        if (!cancelled) setOrder(data.order);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [companyId, docEntry]);

  useEffect(() => {
    const first = files[0];
    if (!first) {
      setPdfUrl(null);
      return;
    }
    const url = URL.createObjectURL(first);
    setPdfUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [files]);

  const lines = useMemo(() => order?.DocumentLines ?? [], [order]);
  const openLines = useMemo(() => lines.filter((l) => !isClosed(l)), [lines]);
  const chosen = useMemo(
    () =>
      lines
        .filter((l) => selected.has(l.LineNum))
        .map((l) => ({ line: l, quantity: selected.get(l.LineNum) ?? 0 })),
    [lines, selected]
  );

  const totals = useMemo(() => {
    let subtotal = 0;
    let tax = 0;
    for (const { line, quantity } of chosen) {
      const a = lineAmounts(line, quantity);
      subtotal += a.subtotal;
      tax += a.tax;
    }
    return { subtotal, tax, total: subtotal + tax };
  }, [chosen]);

  const invalidLine = chosen.find(({ line, quantity }) => !(quantity > 0) || quantity > maxQuantity(line));
  const limitError = invalidLine && invalidLine.quantity > 0 ? lineLimitError(invalidLine.line, invalidLine.quantity) : null;
  const nonPdf = files.find((f) => !isPdf(f));
  const missing: string[] = [];
  if (chosen.length === 0) missing.push('selecciona al menos una línea');
  if (invalidLine) missing.push(limitError ?? `revisa la cantidad de la línea ${invalidLine.line.LineNum + 1}`);
  if (choosing && choice.problem) missing.push(choice.problem);
  if (!invoiceNumber.trim()) missing.push('ingresa el número de la factura');
  if (files.length === 0) missing.push('adjunta el PDF de la factura');
  if (nonPdf) missing.push(`«${nonPdf.name}» no es un PDF`);
  const ready = missing.length === 0;

  const toggleLine = (line: OrderLine) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(line.LineNum)) next.delete(line.LineNum);
      else next.set(line.LineNum, maxQuantity(line));
      return next;
    });
  };

  const allSelected = openLines.length > 0 && openLines.every((l) => selected.has(l.LineNum));
  const toggleAll = () => {
    setSelected(allSelected ? new Map() : new Map(openLines.map((l) => [l.LineNum, maxQuantity(l)])));
  };

  const setQuantity = (lineNum: number, value: string | number) => {
    setSelected((prev) => {
      const next = new Map(prev);
      next.set(lineNum, value === '' ? null : Number(value));
      return next;
    });
  };

  const submit = async () => {
    if (!order || !target || !ready) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const form = new FormData();
      form.set('companyId', String(target.companyId));
      form.set('orderDocEntry', String(order.DocEntry));
      form.set('invoiceNumber', invoiceNumber.trim());
      form.set('comments', comments.trim());
      if (choosing && choice.authorizer && choice.department) {
        form.set('authorizerId', choice.authorizer.id);
        form.set('departmentId', String(choice.department.id));
      }
      form.set('lines', JSON.stringify(chosen.map(({ line, quantity }) => ({ lineNum: line.LineNum, quantity }))));
      for (const file of files) form.append('files', file, file.name);

      const res = await fetch('/api/invoices/drafts', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudo crear la factura');
      toast.success(`Factura ${invoiceNumber.trim()} enviada a aprobar`);
      onCreated(Number(data.docEntry));
    } catch (e) {
      setSubmitError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const usd = order?.DocCurrency === 'USD' && num(order.DocRate) > 0;

  const totalsPaper = (
    <Paper withBorder radius='md' p='md' maw={420} ml='auto' w='100%'>
      <Stack gap={6}>
        <TotalRow label='Subtotal' value={amount(totals.subtotal, 0)} />
        <TotalRow label='Impuestos' value={amount(totals.tax, 0)} />
        <TotalRow label='Total' value={amount(totals.total, 0)} strong />
        {usd && order ? (
          <TotalRow label={`Total USD (TRM ${amount(order.DocRate)})`} value={amount(totals.total / num(order.DocRate))} />
        ) : null}
        <Text size='xs' c='dimmed' ta='right'>
          Líneas seleccionadas: {chosen.length}
        </Text>
      </Stack>
    </Paper>
  );

  return (
    <Modal
      opened={target != null}
      onClose={submitting ? () => undefined : onClose}
      size='90rem'
      radius='md'
      zIndex={300}
      title={
        <Group gap='sm'>
          <IconShoppingCart size={22} />
          <Title order={3}>Orden de compra: {order?.DocNum ?? ''}</Title>
        </Group>
      }
    >
      {loading && (
        <Group justify='center' py='xl'>
          <Loader size='sm' />
          <Text c='dimmed'>Cargando, por favor espera...</Text>
        </Group>
      )}

      {error && (
        <Alert color='red' title='Error'>
          {error}
        </Alert>
      )}

      {order && (
        <Stepper active={step} onStepClick={(s) => (s < step ? setStep(s) : undefined)} allowNextStepsSelect={false} size='sm'>
          <Stepper.Step label='Líneas y factura' description='Selecciona y adjunta'>
            <Stack gap='md' mt='md'>
              <Card withBorder radius='md' p='md'>
                <Group justify='space-between' align='flex-start' wrap='wrap' gap='md'>
                  <Stack gap={6}>
                    <CompanyLogo name={order.companyName} height={26} />
                    <Text size='sm'>
                      Creada por <b>{order.U_SEND_UserName || '—'}</b>
                    </Text>
                  </Stack>
                  <Button
                    variant='light'
                    radius='xl'
                    leftSection={<IconFileInvoice size={16} />}
                    onClick={() => setRelatedOpened(true)}
                  >
                    Facturas ({order.relatedInvoicesError ? '?' : (order.relatedInvoices?.length ?? 0)})
                  </Button>
                </Group>
                <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing='md' mt='md'>
                  <Field icon={IconBuildingStore} label='Proveedor'>
                    {[order.CardName, order.CardCode].filter(Boolean).join(' · ')}
                  </Field>
                  <Field icon={IconSitemap} label='Departamento'>
                    {order.department?.name ?? order.departmentName ?? 'Sin departamento'}
                  </Field>
                  <Field icon={IconCalendar} label='Fecha de contabilización'>
                    {day(order.DocDate)}
                  </Field>
                  <Field icon={IconCalendar} label='Fecha de entrega'>
                    {day(order.DocDueDate)}
                  </Field>
                </SimpleGrid>
                {order.Comments ? (
                  <Text size='sm' c='dimmed' mt='sm' style={{ whiteSpace: 'pre-wrap' }}>
                    {order.Comments}
                  </Text>
                ) : null}
              </Card>

              {order.relatedInvoicesError && (
                <Alert color='yellow' title='No se pudo consultar si la orden ya tiene facturas'>
                  El servidor vuelve a validar al enviar: no se crea una factura repetida ni por encima de lo disponible.
                </Alert>
              )}

              {order.hasOpenInvoice && (
                <Alert color='yellow' title='Esta orden ya tiene una factura en curso'>
                  Revisa en el tablero que no estés duplicando la factura.
                </Alert>
              )}

              <div>
                <Text fw={700}>1. Selecciona las líneas a facturar</Text>
                <Text size='sm' c='dimmed'>
                  Puedes seleccionar varias líneas para crear una sola factura y ajustar la cantidad de cada una.
                </Text>
              </div>

              <ScrollArea type='auto'>
                <Table striped verticalSpacing='xs' miw={1300} withTableBorder>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th w={40}>
                        <Checkbox
                          aria-label='Seleccionar todas las líneas'
                          checked={allSelected}
                          indeterminate={!allSelected && selected.size > 0}
                          disabled={openLines.length === 0}
                          onChange={toggleAll}
                        />
                      </Table.Th>
                      <Table.Th w={60}>Línea</Table.Th>
                      <Table.Th w={110}>Código</Table.Th>
                      <Table.Th>Artículo</Table.Th>
                      <Table.Th w={100}>Fecha</Table.Th>
                      <Table.Th w={140}>Cantidad a facturar</Table.Th>
                      <Table.Th w={100} ta='right'>
                        Solicitada
                      </Table.Th>
                      <Table.Th w={100} ta='right'>
                        Pendiente
                      </Table.Th>
                      <Table.Th w={130} ta='right'>
                        En facturas por autorizar o causar
                      </Table.Th>
                      <Table.Th w={100} ta='right'>
                        Disponible
                      </Table.Th>
                      <Table.Th w={90}>Cod. impuesto</Table.Th>
                      <Table.Th w={110} ta='right'>
                        Impuesto
                      </Table.Th>
                      <Table.Th w={130} ta='right'>
                        Precio unitario
                      </Table.Th>
                      <Table.Th w={130} ta='right'>
                        Total línea
                      </Table.Th>
                      <Table.Th w={100}>Centro de costo</Table.Th>
                      <Table.Th w={140}>Destino</Table.Th>
                      <Table.Th w={110}>Cuenta</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {lines.map((line) => {
                      const closed = isClosed(line);
                      const isSelected = selected.has(line.LineNum);
                      const quantity = selected.get(line.LineNum);
                      const remaining = num(line.RemainingOpenQuantity);
                      const max = maxQuantity(line);
                      const quantityError =
                        isSelected && (quantity == null || !(quantity > 0))
                          ? 'Mayor que cero'
                          : isSelected && (quantity ?? 0) > max
                            ? `Máximo ${amount(max)}`
                            : undefined;
                      return (
                        <Table.Tr
                          key={line.LineNum}
                          style={closed ? { opacity: 0.5 } : undefined}
                          bg={isSelected ? 'var(--mantine-color-blue-light)' : undefined}
                        >
                          <Table.Td>
                            {closed ? null : (
                              <Checkbox
                                aria-label={`Seleccionar línea ${line.LineNum + 1}`}
                                checked={isSelected}
                                onChange={() => toggleLine(line)}
                              />
                            )}
                          </Table.Td>
                          <Table.Td fw={600}>{line.LineNum + 1}</Table.Td>
                          <Table.Td fw={600}>{line.ItemCode}</Table.Td>
                          <Table.Td>
                            <Text size='sm' lineClamp={2} title={line.ItemDescription}>
                              {line.ItemDescription}
                            </Text>
                            {closed ? (
                              <Text size='xs' c='dimmed'>
                                Línea cerrada
                              </Text>
                            ) : null}
                          </Table.Td>
                          <Table.Td>{day(line.RequiredDate)}</Table.Td>
                          <Table.Td>
                            {isSelected ? (
                              <NumberInput
                                size='xs'
                                value={quantity ?? ''}
                                onChange={(v) => setQuantity(line.LineNum, v)}
                                min={0}
                                max={max}
                                clampBehavior='strict'
                                thousandSeparator='.'
                                decimalSeparator=','
                                allowNegative={false}
                                error={quantityError}
                                aria-label={`Cantidad a facturar de la línea ${line.LineNum + 1}`}
                              />
                            ) : (
                              <Text size='sm' c='dimmed'>
                                {closed ? '—' : amount(max)}
                              </Text>
                            )}
                          </Table.Td>
                          <Table.Td ta='right'>{amount(line.Quantity)}</Table.Td>
                          <Table.Td ta='right'>{amount(remaining)}</Table.Td>
                          <Table.Td ta='right'>
                            {line.PendingInvoiceQuantity == null ? '—' : amount(line.PendingInvoiceQuantity)}
                          </Table.Td>
                          <Table.Td ta='right' fw={600}>
                            {line.AvailableQuantity == null ? '—' : amount(line.AvailableQuantity)}
                          </Table.Td>
                          <Table.Td>{line.TaxCode}</Table.Td>
                          <Table.Td ta='right'>{amount(line.TaxTotal, 0)}</Table.Td>
                          <Table.Td ta='right' style={{ whiteSpace: 'nowrap' }}>
                            {`${line.Currency ?? ''} ${amount(line.UnitPrice ?? line.Price)}`.trim()}
                          </Table.Td>
                          <Table.Td ta='right'>{amount(num(line.LineTotal) + num(line.TaxTotal), 0)}</Table.Td>
                          <Table.Td>{line.CostingCode || '—'}</Table.Td>
                          <Table.Td>
                            <Text size='sm' lineClamp={1} title={line.U_Dest_compra ?? undefined}>
                              {line.U_Dest_compra || '—'}
                            </Text>
                          </Table.Td>
                          <Table.Td>{line.AccountCode || '—'}</Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </ScrollArea>

              {totalsPaper}

              <div>
                <Text fw={700}>2. Quién autoriza y número de la factura</Text>
              </div>
              {choosing ? (
                <Paper withBorder radius='md' p='md' maw={520}>
                  <Stack gap='sm'>
                    {order.department ? null : (
                      <Alert color='yellow' title='La orden de compra no tiene departamento'>
                        Elige quién autoriza la factura.
                      </Alert>
                    )}
                    <InvoiceAuthorizerField state={choice} />
                    <Text size='xs' c='dimmed'>
                      Cambia solo esta factura. La orden de compra queda como está.
                    </Text>
                    {order.department ? (
                      <Group justify='flex-end'>
                        <Button size='xs' variant='default' onClick={() => setChangingAssignee(false)}>
                          Usar el asignado de la orden
                        </Button>
                      </Group>
                    ) : null}
                  </Stack>
                </Paper>
              ) : (
                <Stack gap='xs' align='flex-start'>
                  <AssigneeNotice assignee={order.assignee} />
                  <Button size='compact-xs' variant='light' leftSection={<IconEdit size={12} />} onClick={() => setChangingAssignee(true)}>
                    Modificar
                  </Button>
                  <InvoiceRecipients departmentName={order.department?.name ?? null} recipients={order.authorizers ?? []} />
                </Stack>
              )}
              <Grid>
                <Grid.Col span={{ base: 12, md: 4 }}>
                  <TextInput
                    label='Número de la factura'
                    placeholder='Número de la factura del proveedor'
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.currentTarget.value)}
                    maxLength={100}
                    leftSection={<IconHash size={16} />}
                    required
                  />
                </Grid.Col>
                <Grid.Col span={{ base: 12, md: 8 }}>
                  <Textarea
                    label='Comentarios'
                    placeholder='Escribe aquí tu comentario para el aprobador'
                    value={comments}
                    onChange={(e) => setComments(e.currentTarget.value)}
                    maxLength={COMMENTS_MAX}
                    autosize
                    minRows={2}
                    description={`${comments.length}/${COMMENTS_MAX}`}
                  />
                </Grid.Col>
              </Grid>

              <div>
                <Text fw={700}>3. Sube la factura</Text>
                <Text size='sm' c='dimmed'>
                  Recuerda que debe ir en formato PDF.
                </Text>
              </div>
              <FileInput
                label='Factura en PDF'
                placeholder='Selecciona los archivos de la factura'
                multiple
                accept='application/pdf'
                value={files}
                onChange={setFiles}
                clearable
                leftSection={<IconFileTypePdf size={16} />}
                error={nonPdf ? `«${nonPdf.name}» no es un PDF` : undefined}
              />

              <Group justify='space-between' align='center'>
                <Text size='sm' c='dimmed'>
                  {ready ? '' : `Para continuar: ${missing.join(', ')}.`}
                </Text>
                <Group gap='xs'>
                  <Button variant='default' radius='xl' onClick={onClose}>
                    Cancelar
                  </Button>
                  <Button radius='xl' disabled={!ready} onClick={() => setStep(1)}>
                    Confirmar factura preliminar
                  </Button>
                </Group>
              </Group>
            </Stack>
          </Stepper.Step>

          <Stepper.Step label='Confirmación' description='Revisa y envía a aprobar'>
            <Stack gap='md' mt='md'>
              <Title order={4}>Confirmar factura preliminar {invoiceNumber.trim()}</Title>
              <Grid>
                <Grid.Col span={{ base: 12, md: 7 }}>
                  <Stack gap='md'>
                    <Text fw={700}>1. Confirma las líneas a facturar</Text>
                    <ScrollArea type='auto'>
                      <Table striped withTableBorder verticalSpacing='xs' miw={600}>
                        <Table.Thead>
                          <Table.Tr>
                            <Table.Th w={60}>Línea</Table.Th>
                            <Table.Th w={110}>Artículo</Table.Th>
                            <Table.Th>Descripción</Table.Th>
                            <Table.Th ta='right'>Cantidad</Table.Th>
                            <Table.Th ta='right'>Impuesto</Table.Th>
                            <Table.Th ta='right'>Total línea</Table.Th>
                          </Table.Tr>
                        </Table.Thead>
                        <Table.Tbody>
                          {chosen.map(({ line, quantity }) => {
                            const a = lineAmounts(line, quantity);
                            return (
                              <Table.Tr key={line.LineNum}>
                                <Table.Td>{line.LineNum + 1}</Table.Td>
                                <Table.Td>{line.ItemCode}</Table.Td>
                                <Table.Td>
                                  <Text size='sm' lineClamp={2}>
                                    {line.ItemDescription}
                                  </Text>
                                </Table.Td>
                                <Table.Td ta='right'>{amount(quantity)}</Table.Td>
                                <Table.Td ta='right'>{amount(a.tax, 0)}</Table.Td>
                                <Table.Td ta='right'>{amount(a.total, 0)}</Table.Td>
                              </Table.Tr>
                            );
                          })}
                        </Table.Tbody>
                      </Table>
                    </ScrollArea>
                    {totalsPaper}

                    <Text fw={700}>2. Confirma quién autoriza</Text>
                    {choosing ? (
                      <>
                        <Text size='sm'>
                          La factura queda asignada a <b>{choice.authorizer?.name}</b>.
                        </Text>
                        <InvoiceRecipients departmentName={choice.department?.name ?? null} recipients={choice.recipients} />
                      </>
                    ) : (
                      <>
                        <AssigneeNotice assignee={order.assignee} />
                        <InvoiceRecipients departmentName={order.department?.name ?? null} recipients={order.authorizers ?? []} />
                      </>
                    )}
                  </Stack>
                </Grid.Col>
                <Grid.Col span={{ base: 12, md: 5 }}>
                  <Text fw={700} mb='xs'>
                    3. Confirma el documento de la factura
                  </Text>
                  {pdfUrl ? (
                    <iframe
                      src={pdfUrl}
                      title='Vista previa de la factura'
                      style={{ width: '100%', height: 520, border: '1px solid var(--mantine-color-default-border)', borderRadius: 8 }}
                    />
                  ) : null}
                  {files.length > 1 ? (
                    <Text size='xs' c='dimmed' mt={4}>
                      Se muestra el primero de {files.length} archivos.
                    </Text>
                  ) : null}
                </Grid.Col>
              </Grid>

              {submitError && (
                <Alert color='red' title='No se pudo crear la factura'>
                  {submitError}
                </Alert>
              )}

              <Group justify='flex-end' gap='xs'>
                <Button
                  variant='default'
                  radius='xl'
                  leftSection={<IconArrowLeft size={16} />}
                  onClick={() => setStep(0)}
                  disabled={submitting}
                >
                  Atrás
                </Button>
                <Button
                  radius='xl'
                  color='green'
                  leftSection={<IconSend size={16} />}
                  loading={submitting}
                  disabled={!ready}
                  onClick={() => void submit()}
                >
                  {submitting ? 'Creando factura y enviando a aprobar' : 'Enviar a aprobar'}
                </Button>
              </Group>
            </Stack>
          </Stepper.Step>
        </Stepper>
      )}

      <RelatedInvoicesModal
        opened={relatedOpened}
        invoices={order?.relatedInvoices ?? []}
        failed={Boolean(order?.relatedInvoicesError)}
        onClose={() => setRelatedOpened(false)}
        onOpen={(entry) => companyId != null && setRelatedTarget({ companyId, docEntry: entry })}
      />
      <InvoiceDetailModal target={relatedTarget} onClose={() => setRelatedTarget(null)} zIndex={500} />
    </Modal>
  );
}
