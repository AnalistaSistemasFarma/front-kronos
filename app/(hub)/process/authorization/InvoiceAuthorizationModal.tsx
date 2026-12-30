'use client';

import { useEffect, useState } from 'react';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  Paper,
  ScrollArea,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import {
  IconBuilding,
  IconBuildingStore,
  IconCalendar,
  IconExternalLink,
  IconFileInvoice,
  IconHash,
  IconPaperclip,
  IconSitemap,
  IconThumbDown,
  IconThumbUp,
  IconUser,
} from '@tabler/icons-react';
import toast from 'react-hot-toast';
import { StillCelebration } from '../../../../components/ui/StillCelebration';
import { celebrate } from '../../../../lib/ui/celebrate';
import { INVOICE_COMMENT_MAX } from '../../../../lib/invoices/approval';
import { ATTACHMENT_CLEARED } from '../../../../lib/invoices/assignment';
import InvoiceTracePanel from './InvoiceTracePanel';

export interface InvoiceAuthorizationTarget {
  companyId: number;
  docEntry: number;
}

interface Detail {
  invoice: {
    companyId: number;
    company: string;
    docEntry: number;
    docNum: number | null;
    state: string | null;
    cardCode: string;
    cardName: string;
    invoiceNumber: string;
    createdAt: string | null;
    createdBy: string | null;
    assignedTo: string | null;
    comments: string;
    approverComment: string;
    /** Date, time, person and comment of the authorization, written by SynerLink or SAPSEND. */
    approvalTrace: string;
    rejectionReason: string;
    currency: string;
    rate: number | null;
    vatSum: number;
    total: number;
    totalSys: number;
    invoiceLink: string | null;
    consecutive: string | null;
    department: string;
  };
  lines: {
    lineNum: number;
    itemCode: string;
    description: string;
    quantity: number;
    unitPrice: number;
    currency: string;
    taxCode: string;
    taxTotal: number;
    lineTotal: number;
    accountCode: string;
    costingCode: string;
    destination: string;
  }[];
  attachments: { line: number; name: string; date: string | null }[];
  orderAttachments: { orderDocEntry: number; orderDocNum: number | null; files: { line: number; name: string }[] }[];
  /** The invoice has an attachment in SAP that cannot be read; it does not stop the decision. */
  attachmentsUnavailable: boolean;
  canDecide: boolean;
  isCreator: boolean;
}

const money = (v: number, digits = 2) => (Number.isFinite(v) ? v.toLocaleString('es-CO', { maximumFractionDigits: digits }) : '');
const day = (v: string | null) => (v ? String(v).slice(0, 10) : '');

function Field({ icon: Icon, label, children }: { icon: typeof IconUser; label: string; children: React.ReactNode }) {
  return (
    <div>
      <Group gap={4} c='dimmed' wrap='nowrap'>
        <Icon size={14} />
        <Text size='xs' c='dimmed'>
          {label}
        </Text>
      </Group>
      <Text size='sm' fw={600}>
        {children || '—'}
      </Text>
    </div>
  );
}

export default function InvoiceAuthorizationModal({
  target,
  onClose,
  onDecided,
}: {
  target: InvoiceAuthorizationTarget | null;
  onClose: () => void;
  onDecided: (target: InvoiceAuthorizationTarget, outcome: 'autorizado' | 'rechazado') => void;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'authorize' | 'reject' | null>(null);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);

  useEffect(() => {
    setDetail(null);
    setError(null);
    setMode(null);
    setComment('');
    setDecisionError(null);
    if (!target) return;
    let cancelled = false;
    setLoading(true);
    fetch(`/api/invoices/authorizations/detail?companyId=${target.companyId}&docEntry=${target.docEntry}`, { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'No se pudo cargar la factura');
        if (!cancelled) setDetail(data as Detail);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [target]);

  const decide = async () => {
    if (!target || !mode) return;
    if (mode === 'reject' && !comment.trim()) {
      setDecisionError('Escribe el motivo para no autorizar la factura.');
      return;
    }
    setSending(true);
    setDecisionError(null);
    try {
      const res = await fetch('/api/invoices/authorizations/decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: target.companyId, docEntry: target.docEntry, action: mode, comment: comment.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudo registrar la decisión');
      if (mode === 'authorize') {
        toast.success(<>Factura autorizada<StillCelebration action='authorization' /></>);
        celebrate('authorization');
      } else {
        toast.success('Factura no autorizada');
      }
      if (data.attachmentCleared) toast(ATTACHMENT_CLEARED);
      onDecided(target, mode === 'authorize' ? 'autorizado' : 'rechazado');
    } catch (e) {
      setDecisionError((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  const inv = detail?.invoice;
  const approverComment = inv?.approverComment.trim() ?? '';
  // An invoice without order stores the same text in both fields.
  const documentComment = inv && inv.comments.trim() !== approverComment ? inv.comments.trim() : '';
  const approvalTrace = inv?.approvalTrace.trim() ?? '';
  const rejectionReason = inv?.rejectionReason.trim() ?? '';
  const fileUrl = (line: number, download = false, order?: number) =>
    target
      ? `/api/invoices/authorizations/detail?companyId=${target.companyId}&docEntry=${target.docEntry}&line=${line}${order != null ? `&order=${order}` : ''}${download ? '&download=1' : ''}`
      : '#';

  return (
    <Modal
      opened={target != null}
      onClose={sending ? () => undefined : onClose}
      size='90rem'
      radius='md'
      zIndex={300}
      title={
        <Group gap='sm'>
          <IconFileInvoice size={22} />
          <Title order={3}>Factura de proveedor{inv ? ` · borrador #${inv.docEntry}` : ''}</Title>
          <Badge color='grape' variant='light'>
            Factura
          </Badge>
        </Group>
      }
    >
      {loading && (
        <Group justify='center' py='xl'>
          <Loader size='sm' />
          <Text c='dimmed'>Cargando la factura...</Text>
        </Group>
      )}
      {error && (
        <Alert color='red' title='No se pudo abrir la factura'>
          {error}
        </Alert>
      )}

      {detail && inv && (
        <Stack gap='md'>
          <Card withBorder radius='md' p='md'>
            <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing='md'>
              <Field icon={IconBuildingStore} label='Proveedor'>
                {[inv.cardName, inv.cardCode].filter(Boolean).join(' · ')}
              </Field>
              <Field icon={IconHash} label='Número de factura'>
                {inv.invoiceNumber}
              </Field>
              <Field icon={IconBuilding} label='Empresa'>
                {inv.company}
              </Field>
              <Field icon={IconSitemap} label='Departamento'>
                {inv.department}
              </Field>
              <Field icon={IconUser} label='Asignada a'>
                {inv.assignedTo}
              </Field>
              <Field icon={IconUser} label='Creada por'>
                {inv.createdBy}
              </Field>
              <Field icon={IconCalendar} label='Fecha de creación'>
                {day(inv.createdAt)}
              </Field>
              <Field icon={IconHash} label='Consecutivo'>
                {inv.consecutive}
              </Field>
              <Field icon={IconFileInvoice} label='Moneda'>
                {inv.currency}
              </Field>
            </SimpleGrid>
            {documentComment ? (
              <div style={{ marginTop: 12 }}>
                <Text size='xs' c='dimmed'>
                  Comentarios del documento
                </Text>
                <Text size='sm' style={{ whiteSpace: 'pre-wrap' }}>
                  {documentComment}
                </Text>
              </div>
            ) : null}
          </Card>

          {approverComment ? (
            <Alert color='blue' variant='light' radius='md' title='Comentario para el autorizador'>
              <Text size='sm' style={{ whiteSpace: 'pre-wrap' }}>
                {approverComment}
              </Text>
            </Alert>
          ) : null}
          {approvalTrace ? (
            <Alert color='green' variant='light' radius='md' title='Comentarios de aprobación'>
              <Text size='sm' style={{ whiteSpace: 'pre-wrap' }}>
                {approvalTrace}
              </Text>
            </Alert>
          ) : null}
          {rejectionReason ? (
            <Alert color='red' variant='light' radius='md' title={inv.state === 'LA' ? 'Antes no se autorizó por este motivo' : 'Motivo de no autorización'}>
              <Text size='sm' style={{ whiteSpace: 'pre-wrap' }}>
                {rejectionReason}
              </Text>
            </Alert>
          ) : null}

          <ScrollArea type='auto'>
            <Table striped withTableBorder verticalSpacing='xs' miw={1200} fz='sm'>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Línea</Table.Th>
                  <Table.Th>Artículo</Table.Th>
                  <Table.Th>Descripción</Table.Th>
                  <Table.Th ta='right'>Cantidad</Table.Th>
                  <Table.Th ta='right'>Precio</Table.Th>
                  <Table.Th>IVA</Table.Th>
                  <Table.Th ta='right'>Impuesto</Table.Th>
                  <Table.Th ta='right'>Total línea</Table.Th>
                  <Table.Th>Cuenta</Table.Th>
                  <Table.Th>Norma reparto</Table.Th>
                  <Table.Th>Destino</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {detail.lines.map((l) => (
                  <Table.Tr key={l.lineNum}>
                    <Table.Td>{l.lineNum + 1}</Table.Td>
                    <Table.Td fw={600}>{l.itemCode}</Table.Td>
                    <Table.Td>{l.description}</Table.Td>
                    <Table.Td ta='right'>{money(l.quantity)}</Table.Td>
                    <Table.Td ta='right'>
                      {l.currency} {money(l.unitPrice)}
                    </Table.Td>
                    <Table.Td>{l.taxCode}</Table.Td>
                    <Table.Td ta='right'>{money(l.taxTotal, 0)}</Table.Td>
                    <Table.Td ta='right'>{money(l.lineTotal + l.taxTotal, 0)}</Table.Td>
                    <Table.Td>{l.accountCode || '—'}</Table.Td>
                    <Table.Td>{l.costingCode || '—'}</Table.Td>
                    <Table.Td>{l.destination || '—'}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>

          <SimpleGrid cols={{ base: 1, md: 3 }} spacing='md'>
            <Paper withBorder radius='md' p='md'>
              <Group gap={6} mb='xs'>
                <IconPaperclip size={16} />
                <Text fw={600} size='sm'>
                  Anexos
                </Text>
              </Group>
              <Stack gap={4}>
                {inv.invoiceLink ? (
                  <Anchor href={inv.invoiceLink} target='_blank' rel='noreferrer' size='sm'>
                    <Group gap={4}>
                      Ver factura en OneDrive <IconExternalLink size={14} />
                    </Group>
                  </Anchor>
                ) : null}
                {detail.attachments.map((a) => (
                  <Group key={a.line} gap='xs' wrap='nowrap'>
                    <Anchor href={fileUrl(a.line)} target='_blank' rel='noreferrer' size='sm' lineClamp={1}>
                      {a.name}
                    </Anchor>
                    <Anchor href={fileUrl(a.line, true)} size='xs' c='dimmed'>
                      Descargar
                    </Anchor>
                  </Group>
                ))}
                {detail.attachmentsUnavailable ? (
                  <Text size='sm' c='orange'>
                    SAP no encontró el anexo. Puedes autorizar o no autorizar la factura de todas formas.
                  </Text>
                ) : !inv.invoiceLink && detail.attachments.length === 0 ? (
                  <Text size='sm' c='dimmed'>
                    La factura no tiene anexos.
                  </Text>
                ) : null}
                {detail.orderAttachments.map((o) => (
                  <Stack key={o.orderDocEntry} gap={4} mt='xs'>
                    <Text size='xs' fw={600} c='dimmed'>
                      Anexos de la orden de compra {o.orderDocNum}
                    </Text>
                    {o.files.map((f) => (
                      <Group key={f.line} gap='xs' wrap='nowrap'>
                        <Anchor href={fileUrl(f.line, false, o.orderDocEntry)} target='_blank' rel='noreferrer' size='sm' lineClamp={1}>
                          {f.name}
                        </Anchor>
                        <Anchor href={fileUrl(f.line, true, o.orderDocEntry)} size='xs' c='dimmed'>
                          Descargar
                        </Anchor>
                      </Group>
                    ))}
                  </Stack>
                ))}
              </Stack>
            </Paper>

            <Paper withBorder radius='md' p='md'>
              <InvoiceTracePanel companyId={inv.companyId} docEntry={inv.docEntry} />
            </Paper>

            <Paper withBorder radius='md' p='md'>
              <Stack gap={6}>
                <Group justify='space-between'>
                  <Text size='sm'>Subtotal</Text>
                  <Text size='sm'>{money(inv.total - inv.vatSum, 0)}</Text>
                </Group>
                <Group justify='space-between'>
                  <Text size='sm'>IVA</Text>
                  <Text size='sm'>{money(inv.vatSum, 0)}</Text>
                </Group>
                <Group justify='space-between'>
                  <Text fw={700}>Total {inv.currency}</Text>
                  <Text fw={700}>{money(inv.total, 0)}</Text>
                </Group>
                {inv.totalSys ? (
                  <Group justify='space-between'>
                    <Text size='sm' c='dimmed'>
                      Total USD
                    </Text>
                    <Text size='sm' c='dimmed'>
                      {money(inv.totalSys)}
                    </Text>
                  </Group>
                ) : null}
              </Stack>
            </Paper>
          </SimpleGrid>

          {detail.isCreator && (
            <Alert color='gray'>Tú creaste esta factura: otra persona con el permiso debe autorizarla.</Alert>
          )}
          {!detail.canDecide && !detail.isCreator && (
            <Alert color='gray'>La factura ya no está pendiente de autorización.</Alert>
          )}

          {detail.canDecide && (
            <Stack gap='sm'>
              {mode && (
                <Textarea
                  label={mode === 'authorize' ? 'Comentario (opcional)' : 'Motivo para no autorizar'}
                  placeholder={mode === 'authorize' ? 'Comentario para el registro de aprobación' : 'Explica por qué no se autoriza'}
                  value={comment}
                  onChange={(e) => setComment(e.currentTarget.value)}
                  maxLength={INVOICE_COMMENT_MAX}
                  description={`${comment.length} de ${INVOICE_COMMENT_MAX} caracteres`}
                  autosize
                  minRows={2}
                  required={mode === 'reject'}
                  autoFocus
                />
              )}
              {decisionError && <Alert color='red'>{decisionError}</Alert>}
              <Group justify='flex-end'>
                {mode ? (
                  <>
                    <Button variant='default' onClick={() => setMode(null)} disabled={sending}>
                      Cancelar
                    </Button>
                    <Button
                      color={mode === 'authorize' ? 'teal' : 'red'}
                      leftSection={mode === 'authorize' ? <IconThumbUp size={16} /> : <IconThumbDown size={16} />}
                      loading={sending}
                      onClick={decide}
                    >
                      {mode === 'authorize' ? 'Confirmar autorización' : 'Confirmar que no se autoriza'}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant='light'
                      color='red'
                      leftSection={<IconThumbDown size={16} />}
                      onClick={() => setMode('reject')}
                    >
                      No autorizar
                    </Button>
                    <Button color='teal' leftSection={<IconThumbUp size={16} />} onClick={() => setMode('authorize')}>
                      Autorizar
                    </Button>
                  </>
                )}
              </Group>
            </Stack>
          )}
        </Stack>
      )}
    </Modal>
  );
}
