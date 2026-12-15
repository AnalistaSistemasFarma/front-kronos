'use client';

import { useEffect, useState } from 'react';
import { ActionIcon, Alert, Badge, Button, Group, Loader, Paper, Stack, Text, ThemeIcon, Tooltip } from '@mantine/core';
import { IconExternalLink, IconFileInvoice, IconReceipt, IconReceiptRefund, IconRefresh, IconTruckDelivery } from '@tabler/icons-react';
import type { ChainDoc, ChainKind, DocumentChain } from '../../../../lib/sales/documentChain';
import type { EInvoiceTone, ElectronicInvoice } from '../../../../lib/sales/electronicInvoice';

/**
 * SAP documents that came out of the offer: sales order -> deliveries -> invoices -> credit
 * notes, read live from SAP. A vertical list so it reads well on a phone.
 */

const KIND: Record<ChainKind, { label: string; icon: React.ReactNode; color: string }> = {
  order: { label: 'Pedido de venta', icon: <IconFileInvoice size={16} />, color: 'blue' },
  delivery: { label: 'Entrega', icon: <IconTruckDelivery size={16} />, color: 'teal' },
  invoice: { label: 'Factura', icon: <IconReceipt size={16} />, color: 'green' },
  creditNote: { label: 'Nota crédito', icon: <IconReceiptRefund size={16} />, color: 'orange' },
};
const STATUS: Record<NonNullable<ChainDoc['status']>, { label: string; color: string }> = {
  open: { label: 'Abierto', color: 'blue' },
  closed: { label: 'Cerrado', color: 'gray' },
  cancelled: { label: 'Cancelado', color: 'red' },
};

const TONE_COLOR: Record<EInvoiceTone, string> = { success: 'green', info: 'blue', warning: 'yellow', neutral: 'gray' };

function ElectronicInvoiceInfo({ e, kind }: { e: ElectronicInvoice; kind: ChainKind }) {
  const dates = [e.sentAt ? `Enviada: ${e.sentAt}` : '', e.acceptedAt ? `Aceptada: ${e.acceptedAt}` : ''].filter(Boolean).join(' · ');
  const badge = e.electronicStatus ? (
    <Badge size='sm' variant='dot' color={TONE_COLOR[e.tone]}>Estado electrónico: {e.electronicStatus}</Badge>
  ) : null;
  return (
    <Group gap={8} mt={6} wrap='wrap'>
      {badge && (e.detail ? <Tooltip label={e.detail} multiline w={260}>{badge}</Tooltip> : badge)}
      {dates && <Text size='xs' c='dimmed'>{dates}</Text>}
      {e.viewerUrl && (
        <Button
          component='a'
          href={e.viewerUrl}
          target='_blank'
          rel='noopener noreferrer'
          size='compact-xs'
          variant='light'
          leftSection={<IconExternalLink size={12} />}
        >
          {kind === 'creditNote' ? 'Ver nota crédito' : 'Ver factura'}
        </Button>
      )}
    </Group>
  );
}

const money = (v: number | null, currency: string | null) =>
  v == null ? '—' : `${currency && currency !== 'COP' && currency !== '$' ? `${currency} ` : '$ '}${v.toLocaleString('es-CO', { maximumFractionDigits: 2 })}`;

function DocRow({ d, byEntry }: { d: ChainDoc; byEntry: Map<string, ChainDoc> }) {
  const k = KIND[d.kind];
  const st = d.status ? STATUS[d.status] : null;
  const from = d.baseKind
    ? d.baseEntries.map((e) => byEntry.get(`${d.baseKind}-${e}`)?.docNum ?? e).map((n) => `#${n}`).join(', ')
    : '';
  return (
    <Paper withBorder radius='md' p='xs'>
      <Group justify='space-between' wrap='wrap' gap={6}>
        <Group gap={8} wrap='nowrap'>
          <ThemeIcon size='md' variant='light' color={k.color}>{k.icon}</ThemeIcon>
          <div>
            <Text size='sm' fw={700}>{k.label} #{d.docNum ?? d.docEntry}</Text>
            <Text size='xs' c='dimmed'>
              {d.docDate ?? ''}
              {d.baseKind && from ? ` · desde ${KIND[d.baseKind].label.toLowerCase()} ${from}` : ''}
            </Text>
          </div>
        </Group>
        <Group gap={8} wrap='nowrap'>
          <Text size='sm' fw={600}>{money(d.total, d.currency)}</Text>
          {st && <Badge size='sm' variant='light' color={st.color}>{st.label}</Badge>}
        </Group>
      </Group>
      {d.eInvoice && <ElectronicInvoiceInfo e={d.eInvoice} kind={d.kind} />}
    </Paper>
  );
}

export default function SalesDocumentChain({ requestId }: { requestId: number }) {
  const [chain, setChain] = useState<DocumentChain | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setChain(undefined);
    fetch(`/api/sales/offers/${requestId}/documents`)
      .then(async (r) => {
        const x = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (r.status === 404) return setChain(null);
        if (!r.ok) throw new Error(x.error || 'No se pudo consultar SAP');
        setChain(x.chain ?? null);
      })
      .catch(() => !cancelled && setError('No se pudo consultar SAP. Intente de nuevo en unos minutos.'));
    return () => {
      cancelled = true;
    };
  }, [requestId, reload]);

  const docs = chain ? [...(chain.order ? [chain.order] : []), ...chain.deliveries, ...chain.invoices, ...chain.creditNotes] : [];
  const byEntry = new Map(docs.map((d) => [`${d.kind}-${d.docEntry}`, d]));

  return (
    <div style={{ marginBottom: 16 }}>
      <Group gap={6} mb='xs' justify='space-between'>
        <Group gap={6}>
          <IconReceipt size={18} />
          <Text fw={600} size='sm'>Documentos en SAP (pedido, entregas y facturas)</Text>
        </Group>
        <Tooltip label='Volver a consultar SAP'>
          <ActionIcon variant='subtle' size='sm' aria-label='Volver a consultar SAP' onClick={() => setReload((n) => n + 1)}>
            <IconRefresh size={14} />
          </ActionIcon>
        </Tooltip>
      </Group>
      {error ? (
        <Alert color='yellow' variant='light'>{error}</Alert>
      ) : chain === undefined ? (
        <Group gap={6}><Loader size='xs' /><Text size='xs' c='dimmed'>Consultando SAP…</Text></Group>
      ) : !docs.length ? (
        <Text size='sm' c='dimmed'>Aún no hay pedido de venta en SAP para esta solicitud.</Text>
      ) : (
        <Stack gap={6}>
          {docs.map((d) => <DocRow key={`${d.kind}-${d.docEntry}`} d={d} byEntry={byEntry} />)}
          {chain && chain.order && !chain.invoices.length && (
            <Text size='xs' c='dimmed'>El pedido aún no tiene factura en SAP.</Text>
          )}
        </Stack>
      )}
    </div>
  );
}
