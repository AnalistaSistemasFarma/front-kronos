'use client';

import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, Progress, ScrollArea, SimpleGrid, Table, Text, Tooltip } from '@mantine/core';
import { IconAlertTriangle, IconCash, IconReceipt2, IconRefresh, IconReportMoney } from '@tabler/icons-react';

/**
 * Cupo y cartera por edades del cliente de la oferta (decisión de cartera para el
 * extracupo): porcentaje de uso y de extracupo, excedente, y la cartera vencida por
 * rangos de días con las facturas abiertas. Datos de SAP del momento. Solo lectura.
 */

interface Credit {
  creditLimit: number; pctTolerancia: number; saldo: number; entregasAbiertas: number; pedidosAbiertos: number; otrasOfertas: number; estaOferta: number;
  limiteConTolerancia: number; comprometidoSinOferta: number; comprometido: number; disponible: number; excedente: number;
  pctUso: number | null; pctExtracupo: number | null; excede: boolean;
}
interface Aging { buckets: { key: string; label: string; amount: number; count: number }[]; total: number; vencido: number; pctVencido: number; maxDias: number }
interface Inv { docNum: number; docDate: string; dueDate: string; total: number; pendiente: number; diasVencida: number }
interface Payments {
  from: string; to: string; monthsElapsed: number; total: number; count: number; monthlyAverage: number;
  lastPayment: { date: string; amount: number; docNum: number } | null;
  months: { month: string; amount: number; count: number }[];
  avgDaysToPay: number | null; avgDaysLate: number | null; pctOnTime: number | null; avgTermDays: number | null;
  paymentTerms: string | null;
  openCreditNotes: { docNum: number; date: string; balance: number; comments: string }[];
}
interface Overdue { openCount: number; overdueCount: number; weightedDays: number }
interface Data { credit: Credit; aging: Aging; invoices: Inv[]; invoiceCount: number; today: string; overdue?: Overdue; payments?: Payments | null; paymentError?: string | null }

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1] ?? m}-${m.slice(2, 4)}`;

/** Collections of the current year, real days to pay and open credit notes (payment behavior). */
function PaymentBehaviorBlock({ p, overdue, today }: { p: Payments; overdue?: Overdue; today: string }) {
  const max = Math.max(1, ...p.months.map((m) => m.amount));
  const late = p.avgDaysLate ?? 0;
  const lateColor = p.avgDaysToPay == null ? undefined : late > 60 ? 'red' : late > 15 ? 'orange' : 'green';
  const notesTotal = p.openCreditNotes.reduce((a, n) => a + n.balance, 0);
  return (
    <>
      <Group gap={8} mt='md' mb='xs'>
        <IconReceipt2 size={18} />
        <Text fw={600} size='sm'>Comportamiento de pago</Text>
        <Text size='xs' c='dimmed'>{`(recibos de caja vigentes del ${p.from} al ${today}; efectivo, transferencia y cheques)`}</Text>
      </Group>
      <SimpleGrid cols={{ base: 2, sm: 3, md: 6 }} mb='xs'>
        <Kpi label='Recaudo del año' value={money(p.total)} hint={`${p.count} pago(s)`} />
        <Kpi label='Promedio mensual' value={money(p.monthlyAverage)} hint={`Recaudo ÷ ${p.monthsElapsed} mes(es)`} />
        <Kpi label='Último pago' value={p.lastPayment ? money(p.lastPayment.amount) : 'Sin pagos'} hint={p.lastPayment ? `${p.lastPayment.date} · RC ${p.lastPayment.docNum}` : `Desde el ${p.from}`} color={p.lastPayment ? undefined : 'red'} />
        <Kpi label='Días reales de pago' value={p.avgDaysToPay == null ? '—' : `${p.avgDaysToPay.toLocaleString('es-CO')} días`}
          hint={p.avgDaysToPay == null ? 'Sin facturas pagadas en el año' : `Plazo ${p.paymentTerms ?? `${p.avgTermDays ?? '—'} días`} · ${late.toLocaleString('es-CO')} días después del vencimiento`} color={lateColor} />
        <Kpi label='Pagado a tiempo' value={p.pctOnTime == null ? '—' : pct(p.pctOnTime)} hint='Del valor aplicado a facturas en el año' color={p.pctOnTime == null ? undefined : p.pctOnTime >= 80 ? 'green' : p.pctOnTime >= 50 ? 'orange' : 'red'} />
        <Kpi label='Mora ponderada (vencidas)' value={overdue ? `${overdue.weightedDays.toLocaleString('es-CO')} días` : '—'} hint={overdue ? `${overdue.overdueCount} de ${overdue.openCount} factura(s) vencida(s)` : undefined} color={overdue && overdue.weightedDays > 60 ? 'red' : undefined} />
      </SimpleGrid>
      <Group gap={4} align='flex-end' wrap='nowrap' mb='xs' style={{ overflowX: 'auto' }}>
        {p.months.map((m) => (
          <Tooltip key={m.month} label={`${monthLabel(m.month)}: ${money(m.amount)} · ${m.count} pago(s)`} withArrow>
            <div style={{ flex: 1, minWidth: 34, textAlign: 'center' }}>
              <div style={{ height: 56, display: 'flex', alignItems: 'flex-end' }}>
                <div style={{ width: '100%', height: `${Math.max(m.amount > 0 ? 6 : 2, (m.amount / max) * 56)}px`, background: m.amount > 0 ? 'var(--mantine-color-teal-6)' : 'var(--mantine-color-gray-4)', borderRadius: 3 }} />
              </div>
              <Text size='10px' c='dimmed'>{monthLabel(m.month)}</Text>
            </div>
          </Tooltip>
        ))}
      </Group>
      {p.openCreditNotes.length > 0 ? (
        <Text size='sm'>
          {'Notas crédito abiertas sin cruzar: '}<b>{p.openCreditNotes.length}</b>{' por '}<b>{money(notesTotal)}</b>{' ('}
          {p.openCreditNotes.slice(0, 5).map((n) => `NC ${n.docNum} ${money(n.balance)}`).join(', ')}
          {p.openCreditNotes.length > 5 ? '…' : ''}{').'}
        </Text>
      ) : (
        <Text size='xs' c='dimmed'>Sin notas crédito abiertas.</Text>
      )}
    </>
  );
}

const money = (v: number | null | undefined) => (v == null ? '—' : `$ ${Math.round(v).toLocaleString('es-CO')}`);
const pct = (v: number | null | undefined) => (v == null ? '—' : `${v.toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`);
const BUCKET_COLOR: Record<string, string> = { por_vencer: 'teal', d1_30: 'yellow', d31_60: 'orange', d61_90: 'red', d91_120: 'red', d120: 'grape' };

function Kpi({ label, value, hint, color }: { label: string; value: string; hint?: string; color?: string }) {
  return (
    <Card withBorder radius='md' p='sm'>
      <Text size='xs' c='dimmed'>{label}</Text>
      <Text fz={20} fw={700} c={color}>{value}</Text>
      {hint && <Text size='xs' c='dimmed'>{hint}</Text>}
    </Card>
  );
}

/** Error of the panel: no figures are shown, so nothing old can pass as current. */
export function CreditError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Alert color='yellow' title='Cupo y cartera no disponibles'>
      <Text size='sm' mb='xs'>{message}</Text>
      <Button size='xs' variant='light' color='yellow' leftSection={<IconRefresh size={14} />} onClick={onRetry}>Reintentar</Button>
    </Alert>
  );
}

export default function SalesCreditPanel({ requestId }: { requestId: number | string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    fetch(`/api/sales/credit?requestId=${requestId}`, { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (!r.ok) throw new Error(d.error || 'No se pudo consultar el cupo y la cartera en SAP');
        if (d.credit) setData(d);
      })
      .catch((e) => !cancelled && setError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [requestId, attempt]);

  if (error) return <CreditError message={error} onRetry={() => setAttempt((n) => n + 1)} />;
  if (!data) return <Group gap='xs'><Loader size='xs' /><Text size='sm' c='dimmed'>Consultando cupo y cartera en SAP…</Text></Group>;
  const c = data.credit;
  const a = data.aging;
  const usoColor = c.excede ? 'red' : (c.pctUso ?? 0) > 100 ? 'orange' : 'green';

  return (
    <Card withBorder radius='md' p='md' bg='var(--app-surface-raised)'>
      <Group justify='space-between' mb='sm' wrap='wrap'>
        <Group gap={8}>
          <IconReportMoney size={20} />
          <Text fw={700}>Cupo y cartera del cliente</Text>
        </Group>
        {c.excede ? (
          <Badge color='red' leftSection={<IconAlertTriangle size={12} />}>Excede el cupo en {money(c.excedente)}</Badge>
        ) : (
          <Badge color='green'>Dentro del cupo</Badge>
        )}
      </Group>

      <SimpleGrid cols={{ base: 2, sm: 4 }} mb='sm'>
        <Kpi label='Límite de crédito' value={money(c.creditLimit)} hint={`Con tolerancia ${c.pctTolerancia} %: ${money(c.limiteConTolerancia)}`} />
        <Kpi label='Comprometido con esta oferta' value={money(c.comprometido)} hint={`Antes de la oferta: ${money(c.comprometidoSinOferta)}`} color={usoColor} />
        <Kpi label='Uso del cupo' value={pct(c.pctUso)} hint={c.pctExtracupo ? `Extracupo: ${pct(c.pctExtracupo)} sobre el límite` : 'Sin extracupo'} color={usoColor} />
        <Kpi label='Disponible antes de la oferta' value={money(c.disponible)} hint={`Esta oferta: ${money(c.estaOferta)}`} color={c.disponible < c.estaOferta ? 'red' : undefined} />
      </SimpleGrid>
      {c.pctUso != null && <Progress value={Math.min(100, ((c.comprometido / Math.max(1, c.limiteConTolerancia)) * 100))} color={usoColor} size='sm' mb='xs' />}
      <Text size='xs' c='dimmed' mb='md'>
        Comprometido = saldo {money(c.saldo)} + entregas abiertas {money(c.entregasAbiertas)} + pedidos abiertos {money(c.pedidosAbiertos)} + otras ofertas en autorización {money(c.otrasOfertas)} + esta oferta {money(c.estaOferta)}.
      </Text>

      <Group gap={8} mb='xs'>
        <IconCash size={18} />
        <Text fw={600} size='sm'>Cartera por edades</Text>
        <Text size='xs' c='dimmed'>(facturas abiertas, por días vencidos al {data.today})</Text>
      </Group>
      <SimpleGrid cols={{ base: 2, sm: 3, md: 6 }} mb='xs'>
        {a.buckets.map((b) => (
          <Card key={b.key} withBorder radius='md' p='xs' style={{ borderLeft: `4px solid var(--mantine-color-${BUCKET_COLOR[b.key]}-6)` }}>
            <Text size='xs' c='dimmed'>{b.label}</Text>
            <Text fw={700} size='sm'>{money(b.amount)}</Text>
            <Text size='xs' c='dimmed'>{b.count} factura(s)</Text>
          </Card>
        ))}
      </SimpleGrid>
      <Text size='sm' mb='sm'>
        Total cartera <b>{money(a.total)}</b> · vencida <b style={{ color: a.vencido > 0 ? 'var(--mantine-color-red-7)' : undefined }}>{money(a.vencido)}</b> ({pct(a.pctVencido)}) · factura más vencida: <b>{a.maxDias} días</b>
      </Text>
      {data.invoices.length > 0 && (
        <ScrollArea h={220} type='auto'>
          <Table striped stickyHeader verticalSpacing={4} style={{ minWidth: 560 }}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Factura</Table.Th><Table.Th>Fecha</Table.Th><Table.Th>Vence</Table.Th>
                <Table.Th style={{ textAlign: 'right' }}>Total</Table.Th><Table.Th style={{ textAlign: 'right' }}>Pendiente</Table.Th><Table.Th style={{ textAlign: 'right' }}>Días vencida</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.invoices.map((i) => (
                <Table.Tr key={i.docNum}>
                  <Table.Td>{i.docNum}</Table.Td><Table.Td>{i.docDate}</Table.Td><Table.Td>{i.dueDate}</Table.Td>
                  <Table.Td style={{ textAlign: 'right' }}>{money(i.total)}</Table.Td><Table.Td style={{ textAlign: 'right' }}>{money(i.pendiente)}</Table.Td>
                  <Table.Td style={{ textAlign: 'right' }}><Text size='sm' fw={i.diasVencida > 0 ? 700 : 400} c={i.diasVencida > 90 ? 'red' : i.diasVencida > 30 ? 'orange' : i.diasVencida > 0 ? 'yellow.8' : 'dimmed'}>{i.diasVencida > 0 ? i.diasVencida : 'Por vencer'}</Text></Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      )}
      {data.invoiceCount > data.invoices.length && <Text size='xs' c='dimmed' mt={4}>Se muestran las {data.invoices.length} más vencidas de {data.invoiceCount}.</Text>}
      {data.payments ? <PaymentBehaviorBlock p={data.payments} overdue={data.overdue} today={data.today} /> : null}
      {data.paymentError ? <Alert color='yellow' mt='sm' p='xs'>{`Comportamiento de pago: ${data.paymentError}`}</Alert> : null}
    </Card>
  );
}
