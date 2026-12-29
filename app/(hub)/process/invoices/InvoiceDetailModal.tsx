'use client';

import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Grid,
  Group,
  Loader,
  Modal,
  Paper,
  ScrollArea,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconBuildingStore,
  IconCalendar,
  IconDownload,
  IconExternalLink,
  IconEdit,
  IconEye,
  IconFileInvoice,
  IconHash,
  IconPaperclip,
  IconSend,
  IconSitemap,
  IconUser,
} from '@tabler/icons-react';
import toast from 'react-hot-toast';
import CompanyLogo from '../../../../components/ui/CompanyLogo';
import ViewOnlineButton from '../../../../components/orion/ViewOnlineButton';
import { ATTACHMENT_CLEARED, REASSIGNABLE_STATES } from '../../../../lib/invoices/assignment';
import { InvoiceAuthorizerField, useInvoiceAuthorizers } from './InvoiceDepartmentField';

export interface InvoiceDetailTarget {
  companyId: number;
  docEntry: number;
}

interface AttachmentFile {
  line: number;
  name: string;
  date: string | null;
}

interface OrderAttachments {
  orderDocEntry: number;
  orderDocNum: number | null;
  files: AttachmentFile[];
}

type DraftLine = Record<string, unknown>;
type Draft = Record<string, unknown> & {
  companyId: number;
  companyName: string;
  DocumentLines?: DraftLine[];
};

const STATES: Record<string, { label: string; color: string }> = {
  none: { label: 'Por adjuntar factura', color: 'gray' },
  B: { label: 'Por enviar a aprobar', color: 'violet' },
  LA: { label: 'Pendiente de autorización', color: 'yellow' },
  A: { label: 'Autorizada', color: 'green' },
  NAD: { label: 'No autorizada', color: 'red' },
};

const text = (v: unknown) => (v == null ? '' : String(v));
const day = (v: unknown) => (v ? String(v).slice(0, 10) : '');
const amount = (v: unknown, digits = 2) => {
  const n = Number(v);
  return v == null || v === '' || Number.isNaN(n) ? '' : n.toLocaleString('es-CO', { maximumFractionDigits: digits });
};

function stateOf(draft: Draft) {
  const raw = text(draft.U_SEND_State).trim();
  const key = raw === '' || raw.toLowerCase() === 'null' ? 'none' : raw;
  return STATES[key] ?? { label: key, color: 'gray' };
}

const LINE_COLUMNS: {
  label: string;
  render: (l: DraftLine) => ReactNode;
  align?: 'right';
  optional?: boolean;
}[] = [
  { label: 'Línea', render: (l) => Number(l.LineNum ?? 0) + 1 },
  { label: 'Código', render: (l) => text(l.ItemCode), optional: true },
  { label: 'Artículo', render: (l) => text(l.ItemDescription) },
  { label: 'Fecha', render: (l) => day(l.RequiredDate ?? l.ShipDate), optional: true },
  { label: 'Cantidad', render: (l) => amount(l.Quantity), align: 'right' },
  { label: 'Cod. impuesto', render: (l) => text(l.TaxCode) },
  { label: 'Impuesto', render: (l) => amount(l.TaxTotal), align: 'right' },
  { label: 'Precio unitario', render: (l) => `${text(l.Currency)} ${amount(l.UnitPrice ?? l.Price)}`.trim(), align: 'right' },
  {
    label: 'Total línea',
    render: (l) => amount(Number(l.Quantity ?? 0) * Number(l.UnitPrice ?? l.Price ?? 0) + Number(l.TaxTotal ?? 0), 0),
    align: 'right',
  },
  { label: 'Centro de costo', render: (l) => text(l.CostingCode), optional: true },
  { label: 'Destino', render: (l) => text(l.U_Dest_compra), optional: true },
  { label: 'Cuenta', render: (l) => text(l.AccountCode), optional: true },
  { label: 'Versión', render: (l) => text(l.U_version), optional: true },
  { label: 'Orden base', render: (l) => (Number(l.BaseType) === 22 ? text(l.BaseRef || l.BaseEntry) : ''), optional: true },
];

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

function Note({ title, color, children }: { title: string; color: string; children: ReactNode }) {
  return (
    <Alert title={title} color={color} variant='light' radius='md'>
      <Text size='sm' style={{ whiteSpace: 'pre-wrap' }}>
        {children}
      </Text>
    </Alert>
  );
}

interface AttachmentRow {
  key: string;
  name: string;
  detail: string;
  openUrl: string;
  inlineSrc?: string;
  webUrl?: string;
  downloadUrl?: string;
}

function AttachmentsCard({ title, files }: { title: string; files: AttachmentRow[] }) {
  return (
    <Card shadow='sm' p='lg' radius='md' withBorder>
      <Group justify='space-between' align='center' mb='md' wrap='wrap'>
        <Title order={4} className='flex items-center gap-2'>
          <IconEye size={20} />
          {title}
          {files.length > 0 ? (
            <Text span size='sm' c='dimmed' fw={400}>
              ({files.length})
            </Text>
          ) : null}
        </Title>
      </Group>

      {files.length === 0 ? (
        <Text size='sm' c='dimmed'>
          La factura no tiene archivos adjuntos.
        </Text>
      ) : (
        <ScrollArea.Autosize mah={{ base: 'none', sm: 360 }} offsetScrollbars type='auto' className='doc-attachments-scroll'>
          <Table
            className='doc-table'
            horizontalSpacing='md'
            verticalSpacing='sm'
            highlightOnHover
            withTableBorder
            withColumnBorders={false}
            style={{ width: '100%' }}
          >
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Documento</Table.Th>
                <Table.Th style={{ width: 160 }}>Abrir</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {files.map((file) => (
                <Table.Tr key={file.key}>
                  <Table.Td data-label='Documento'>
                    <Group gap={8} wrap='nowrap'>
                      <IconPaperclip size={16} style={{ flexShrink: 0 }} />
                      <div style={{ minWidth: 0 }}>
                        <Text size='sm' fw={600} lineClamp={2}>
                          {file.name}
                        </Text>
                        <Text size='xs' c='dimmed' mt={2}>
                          {file.detail}
                        </Text>
                      </div>
                    </Group>
                  </Table.Td>
                  <Table.Td data-label='Abrir'>
                    <Group gap={6} wrap='nowrap'>
                      <ViewOnlineButton
                        fileName={file.name}
                        href={file.openUrl}
                        inlineSrc={file.inlineSrc ?? null}
                        webUrl={file.webUrl ?? null}
                        downloadUrl={file.downloadUrl ?? null}
                      />
                      <UnstyledButton
                        component='a'
                        href={file.openUrl}
                        target='_blank'
                        rel='noopener noreferrer'
                        aria-label={`Abrir ${file.name}`}
                        style={{ fontSize: 13, color: 'var(--mantine-color-blue-6)', fontWeight: 600 }}
                      >
                        Abrir
                      </UnstyledButton>
                      {file.downloadUrl ? (
                        <Tooltip label='Descargar'>
                          <ActionIcon
                            component='a'
                            href={file.downloadUrl}
                            variant='subtle'
                            color='blue'
                            size='sm'
                            aria-label={`Descargar ${file.name}`}
                          >
                            <IconDownload size={16} />
                          </ActionIcon>
                        </Tooltip>
                      ) : null}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea.Autosize>
      )}
    </Card>
  );
}

function TotalRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Group justify='space-between' gap='xl' wrap='nowrap'>
      <Text size='sm' fw={700} tt='uppercase'>
        {label}
      </Text>
      <Text size={strong ? 'md' : 'sm'} fw={strong ? 700 : 500}>
        {value || '—'}
      </Text>
    </Group>
  );
}

function AssigneeEditor({
  target,
  onCancel,
  onSaved,
}: {
  target: InvoiceDetailTarget;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const state = useInvoiceAuthorizers(target.companyId, true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!state.authorizer || !state.department) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/invoices/assignee', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...target, authorizerId: state.authorizer.id, departmentId: state.department.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudo modificar el asignado');
      toast.success(`Factura asignada a ${state.authorizer.name}`);
      if (data.attachmentCleared) toast(ATTACHMENT_CLEARED);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Paper withBorder radius='md' p='md' maw={520}>
      <Stack gap='sm'>
        <Text size='sm' fw={600}>
          Modificar el asignado
        </Text>
        <InvoiceAuthorizerField state={state} />
        <Text size='xs' c='dimmed'>
          Cambia solo esta factura. La orden de compra queda como está.
        </Text>
        {error && <Alert color='red'>{error}</Alert>}
        <Group justify='flex-end' gap='xs'>
          <Button variant='default' size='xs' onClick={onCancel} disabled={saving}>
            Cancelar
          </Button>
          <Button size='xs' onClick={() => void save()} loading={saving} disabled={state.problem != null}>
            Guardar
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}

export default function InvoiceDetailModal({
  target,
  onClose,
  onChanged,
  zIndex,
}: {
  target: InvoiceDetailTarget | null;
  onClose: () => void;
  onChanged?: () => void;
  zIndex?: number;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [attachments, setAttachments] = useState<AttachmentFile[]>([]);
  const [orderAttachments, setOrderAttachments] = useState<OrderAttachments[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [version, setVersion] = useState(0);
  const [resending, setResending] = useState(false);
  const cancelEditing = useCallback(() => setEditing(false), []);

  useEffect(() => {
    setEditing(false);
    if (!target) return;
    let cancelled = false;
    setDraft(null);
    setAttachments([]);
    setOrderAttachments([]);
    setError(null);
    setLoading(true);
    fetch(`/api/invoices?companyId=${target.companyId}&docEntry=${target.docEntry}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'No se pudo cargar la factura');
        if (cancelled) return;
        setDraft(data.invoice ?? null);
        setAttachments(Array.isArray(data.attachments) ? data.attachments : []);
        setOrderAttachments(Array.isArray(data.orderAttachments) ? data.orderAttachments : []);
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [target, version]);

  const fileUrl = (line: number, download = false, order?: number) =>
    target
      ? `/api/invoices?companyId=${target.companyId}&docEntry=${target.docEntry}&line=${line}${order != null ? `&order=${order}` : ''}${download ? '&download=1' : ''}`
      : '#';

  const resend = async () => {
    if (!target) return;
    setResending(true);
    try {
      const res = await fetch('/api/invoices/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(target),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudo enviar de nuevo la factura');
      toast.success('Factura enviada de nuevo a aprobar');
      if (data.attachmentCleared) toast(ATTACHMENT_CLEARED);
      setVersion((v) => v + 1);
      onChanged?.();
    } catch (e) {
      toast.error((e as Error).message, { duration: 8000 });
    } finally {
      setResending(false);
    }
  };

  const lines = draft?.DocumentLines ?? [];
  const columns = LINE_COLUMNS.filter((c) => !c.optional || lines.some((l) => text(c.render(l)).trim() !== ''));
  const state = draft ? stateOf(draft) : null;
  const invoiceLink = text(draft?.U_link_factura).trim(); // english-check-ignore: SAP field name
  const cancelReason = text(draft?.U_Motivo_Can_Solicitud).trim();
  const accountingComment = text(draft?.U_SEND_InterComments).trim();
  const approvalComment = text(draft?.U_SEND_Transability).trim();
  const comments = text(draft?.Comments).trim();
  const departmentName = text(draft?.departmentName).trim();

  return (
    <Modal
      opened={target != null}
      onClose={onClose}
      zIndex={zIndex}
      size='80rem'
      radius='md'
      title={
        <Group gap='sm'>
          <IconFileInvoice size={22} />
          <Title order={3}>Factura de compra: {target?.docEntry}</Title>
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

      {draft && state && (
        <Stack gap='md'>
          <Card withBorder radius='md' p='md'>
            <Group justify='space-between' align='flex-start' wrap='wrap' gap='md'>
              <Stack gap={6}>
                <Group gap='xs'>
                  <Badge color={state.color} variant='light' size='lg' styles={{ root: { textTransform: 'none' } }}>
                    {state.label}
                  </Badge>
                  <CompanyLogo name={draft.companyName} height={26} />
                </Group>
                <Group gap='xs'>
                  <Text size='sm'>
                    Asignada a <b>{text(draft.U_SEND_UserName) || '—'}</b>
                  </Text>
                  {!editing && REASSIGNABLE_STATES.includes(text(draft.U_SEND_State).trim()) ? (
                    <Button size='compact-xs' variant='light' leftSection={<IconEdit size={12} />} onClick={() => setEditing(true)}>
                      Modificar
                    </Button>
                  ) : null}
                </Group>
                {text(draft.createdByName) ? (
                  <Text size='sm' c='dimmed'>
                    Creada por {text(draft.createdByName)}
                  </Text>
                ) : null}
                <Text size='sm' c='dimmed'>
                  Consecutivo {text(draft.U_consecutivo_drive) /* english-check-ignore: SAP field name */ || '—'}
                </Text>
              </Stack>
              <Group gap='xs'>
                {text(draft.U_SEND_State).trim() === 'NAD' ? (
                  <Button radius='xl' leftSection={<IconSend size={16} />} loading={resending} disabled={editing} onClick={() => void resend()}>
                    Enviar de nuevo a aprobar
                  </Button>
                ) : null}
                {invoiceLink ? (
                  <Button
                    component='a'
                    href={invoiceLink}
                    target='_blank'
                    rel='noopener noreferrer'
                    variant='light'
                    radius='xl'
                    leftSection={<IconExternalLink size={16} />}
                  >
                    Ver factura
                  </Button>
                ) : null}
              </Group>
            </Group>
          </Card>

          {editing && target ? (
            <AssigneeEditor
              target={target}
              onCancel={cancelEditing}
              onSaved={() => {
                setEditing(false);
                setVersion((v) => v + 1);
                onChanged?.();
              }}
            />
          ) : null}

          {/* Document data. */}
          <Paper withBorder radius='md' p='md'>
            <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing='md'>
              <Field icon={IconBuildingStore} label='Proveedor'>
                {[text(draft.CardName), text(draft.CardCode)].filter(Boolean).join(' · ')}
              </Field>
              <Field icon={IconHash} label='Número de factura'>
                {text(draft.NumAtCard)}
              </Field>
              <Field icon={IconSitemap} label='Departamento'>
                {departmentName || 'Sin departamento'}
              </Field>
              <Field icon={IconUser} label='Correo del asignado'>
                {text(draft.U_SEND_UserEmail)}
              </Field>
              <Field icon={IconCalendar} label='Fecha de contabilización'>
                {day(draft.DocDate)}
              </Field>
              <Field icon={IconCalendar} label='Fecha de entrega'>
                {day(draft.DocDueDate)}
              </Field>
              <Field icon={IconCalendar} label='Fecha del documento'>
                {day(draft.CreationDate)}
              </Field>
              <Field icon={IconCalendar} label='Fecha requerida'>
                {day(draft.RequriedDate)}
              </Field>
            </SimpleGrid>
          </Paper>

          <div>
            <Text fw={600} size='sm' mb={6}>
              Líneas ({lines.length})
            </Text>
            <Table.ScrollContainer minWidth={Math.max(700, columns.length * 100)}>
              <Table withTableBorder striped highlightOnHover verticalSpacing={4} fz='xs'>
                <Table.Thead>
                  <Table.Tr>
                    {columns.map((c) => (
                      <Table.Th key={c.label} style={{ textAlign: c.align ?? 'left', whiteSpace: 'nowrap' }}>
                        {c.label}
                      </Table.Th>
                    ))}
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {lines.length === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={columns.length}>
                        <Text size='sm' c='dimmed' ta='center' py='sm'>
                          La factura no tiene líneas.
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ) : (
                    lines.map((l, i) => (
                      <Table.Tr
                        key={i}
                        style={l.LineStatus === 'bost_Close' ? { opacity: 0.6 } : undefined}
                        title={l.LineStatus === 'bost_Close' ? 'Línea cerrada' : undefined}
                      >
                        {columns.map((c) => (
                          <Table.Td key={c.label} style={{ textAlign: c.align ?? 'left' }}>
                            {c.render(l)}
                          </Table.Td>
                        ))}
                      </Table.Tr>
                    ))
                  )}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </div>

          <AttachmentsCard
            title='Archivos de la factura'
            files={[
              ...(invoiceLink
                ? [{ key: 'invoice', name: 'Factura del proveedor', detail: 'OneDrive', openUrl: invoiceLink, webUrl: invoiceLink }]
                : []),
              ...attachments.map((f) => ({
                key: `sap-${f.line}`,
                name: f.name,
                detail: f.date ? `Anexo en SAP · ${day(f.date)}` : 'Anexo en SAP',
                openUrl: fileUrl(f.line),
                inlineSrc: fileUrl(f.line),
                downloadUrl: fileUrl(f.line, true),
              })),
            ]}
          />
          {orderAttachments.map((o) => (
            <AttachmentsCard
              key={o.orderDocEntry}
              title={`Archivos de la orden de compra ${o.orderDocNum ?? ''}`.trim()}
              files={o.files.map((f) => ({
                key: `order-${o.orderDocEntry}-${f.line}`,
                name: f.name,
                detail: f.date ? `Anexo de la orden · ${day(f.date)}` : 'Anexo de la orden',
                openUrl: fileUrl(f.line, false, o.orderDocEntry),
                inlineSrc: fileUrl(f.line, false, o.orderDocEntry),
                downloadUrl: fileUrl(f.line, true, o.orderDocEntry),
              }))}
            />
          ))}

          <Grid gutter='md'>
            <Grid.Col span={{ base: 12, md: 7 }}>
              <Stack gap='sm'>
                <div>
                  <Text size='xs' fw={700} tt='uppercase' c='dimmed'>
                    Comentarios
                  </Text>
                  <Text size='sm' style={{ whiteSpace: 'pre-wrap' }}>
                    {comments || '—'}
                  </Text>
                </div>
                {cancelReason ? (
                  <Note title='Motivos de cancelación' color='red'>
                    {cancelReason}
                  </Note>
                ) : null}
                {accountingComment ? (
                  <Note title='Comentario del área de contabilidad' color='gray'>
                    {accountingComment}
                  </Note>
                ) : null}
                {approvalComment ? (
                  <Note title='Comentarios de aprobación' color='green'>
                    {approvalComment}
                  </Note>
                ) : null}
              </Stack>
            </Grid.Col>

            {/* Totals. */}
            <Grid.Col span={{ base: 12, md: 5 }}>
              <Paper withBorder radius='md' p='md'>
                <Stack gap={6}>
                  <TotalRow label='IVA' value={amount(draft.VatSum)} />
                  <TotalRow label='Total USD' value={amount(draft.DocTotalSys)} />
                  <TotalRow label='Total COP' value={amount(draft.DocTotal)} strong />
                  {text(draft.DocCurrency) ? (
                    <Text size='xs' c='dimmed' ta='right'>
                      Moneda del documento: {text(draft.DocCurrency)}
                      {draft.DocCurrency === 'USD' && lines[0]?.Rate ? ` · TRM ${amount(lines[0].Rate)}` : ''}
                    </Text>
                  ) : null}
                </Stack>
              </Paper>
            </Grid.Col>
          </Grid>
        </Stack>
      )}
    </Modal>
  );
}
