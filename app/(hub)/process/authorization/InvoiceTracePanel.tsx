'use client';

import { useEffect, useState } from 'react';
import { Alert, Loader, Stack, Text, Timeline } from '@mantine/core';

interface TraceRequest {
  docEntry: number;
  docNum: number | null;
  date: string | null;
  missing: boolean;
}

interface TraceOrder extends TraceRequest {
  requests: TraceRequest[];
}

interface Trace {
  invoice: { docEntry: number; state: string | null; createdAt: string | null };
  orders: TraceOrder[];
}

const STATE_LABEL: Record<string, string> = {
  LA: 'Pendiente de autorización',
  A: 'Autorizada',
  NAD: 'No autorizada',
  B: 'En borrador',
};

const day = (v: string | null) => (v ? String(v).slice(0, 10) : '');
const docLabel = (d: TraceRequest) =>
  d.missing ? `#${d.docEntry} (no se encontró en SAP)` : `No. ${d.docNum ?? d.docEntry}${d.date ? ` · ${day(d.date)}` : ''}`;

export default function InvoiceTracePanel({ companyId, docEntry }: { companyId: number; docEntry: number }) {
  const [trace, setTrace] = useState<Trace | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setTrace(null);
    setError(null);
    fetch(`/api/invoices/authorizations/trace?companyId=${companyId}&docEntry=${docEntry}`, { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'No se pudo consultar la trazabilidad');
        if (!cancelled) setTrace(data as Trace);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [companyId, docEntry]);

  if (error) return <Alert color='red'>{error}</Alert>;
  if (!trace) return <Loader size='sm' />;

  const requests = trace.orders.flatMap((o) => o.requests);
  const uniqueRequests = [...new Map(requests.map((r) => [r.docEntry, r])).values()];
  const withOrder = trace.orders.length > 0;

  return (
    <Stack gap='xs'>
      <Text fw={600} size='sm'>
        Trazabilidad
      </Text>
      <Timeline active={2} bulletSize={18} lineWidth={2}>
        <Timeline.Item title='Solicitud de compra'>
          <Text size='xs' c='dimmed'>
            {uniqueRequests.length > 0
              ? uniqueRequests.map(docLabel).join(' | ')
              : withOrder
                ? 'La orden no viene de una solicitud'
                : 'Sin solicitud'}
          </Text>
        </Timeline.Item>
        <Timeline.Item title={trace.orders.length > 1 ? `Órdenes de compra (${trace.orders.length})` : 'Orden de compra'}>
          {withOrder ? (
            trace.orders.map((o) => (
              <Text key={o.docEntry} size='xs' c='dimmed'>
                {docLabel(o)}
              </Text>
            ))
          ) : (
            <Text size='xs' c='dimmed'>
              Factura sin orden de compra
            </Text>
          )}
        </Timeline.Item>
        <Timeline.Item title={`Factura · borrador #${trace.invoice.docEntry}`}>
          <Text size='xs' c='dimmed'>
            {STATE_LABEL[String(trace.invoice.state ?? '')] ?? (trace.invoice.state || 'Sin estado')}
            {trace.invoice.createdAt ? ` · ${day(trace.invoice.createdAt)}` : ''}
          </Text>
        </Timeline.Item>
      </Timeline>
    </Stack>
  );
}
