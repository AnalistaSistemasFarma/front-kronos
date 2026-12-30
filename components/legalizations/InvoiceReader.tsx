'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  NumberInput,
  Paper,
  Progress,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { IconCheck, IconPencil, IconRobot, IconSparkles, IconTrash } from '@tabler/icons-react';
import { loadInvoiceFiles, readInvoicesWithAgent, type ChatAgent } from '../../lib/legalizations/agentReader';
import {
  NO_HISTORY,
  fillGaps,
  invoiceIssues,
  invoiceKey,
  lineIssues,
  linesTotal,
  lineTotal,
  type InvoiceLine,
  type LegalizationCatalog,
  type PersonHistory,
  type ReadInvoice,
  type SupplierFacts,
} from '../../lib/legalizations/invoiceReading';
import { tableRowsFromInvoices } from '../../lib/legalizations/requestTable';
import type { TableColumn, TableRow } from '../../lib/requests-general/tableField';

const MAX_FILE_BYTES = 6 * 1024 * 1024;
const AGENT_KEY = 'legalizations-agent';
const DONE_KEY = 'legalizations-read-';
/** The page may mount the card again while it loads: the reading starts when it is still. */
const AUTO_START_MS = 800;
/** Requests being read in this tab: the page may mount the card twice. */
const reading = new Set<number>();

const money = (n: number) => `$${Math.round(n).toLocaleString('es-CO')}`;
/** What stops the draft. A supplier that is missing does not: that opens its own task. */
const blockingIssues = (invoice: ReadInvoice, all: ReadInvoice[], catalog: LegalizationCatalog, recorded: Record<string, string>) => [
  ...invoiceIssues({ ...invoice, supplierRegistered: undefined }, all, catalog, recorded),
  ...invoice.lines.flatMap((l) => lineIssues(l, catalog)),
];

function EditInvoice({ invoice, catalog, onSave, onClose }: {
  invoice: ReadInvoice;
  catalog: LegalizationCatalog;
  onSave: (next: ReadInvoice) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(invoice);
  const setLine = (i: number, patch: Partial<InvoiceLine>) =>
    // A line corrected by hand is no longer a doubt of the agent.
    setDraft((d) => ({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch, confidence: 'high' } : l)) }));
  const setTax = (i: number, code: string) => {
    const rate = catalog.taxCodes.find((t) => t.code === code)?.rate ?? 0;
    setLine(i, { taxCode: code, tax: Math.round((draft.lines[i].base * rate) / 100) });
  };
  const addLine = () =>
    setDraft((d) => ({
      ...d,
      lines: [
        ...d.lines,
        {
          description: '', conceptCode: d.lines[0]?.conceptCode ?? '', taxCode: '', costCenter: d.lines[0]?.costCenter ?? '',
          base: 0, tax: 0, confidence: 'high', reason: '',
        },
      ],
    }));
  return (
    <Paper withBorder radius='md' p='sm'>
      <Text fw={600} mb='xs'>Corregir factura</Text>
      <Stack gap='sm'>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='sm'>
          <TextInput label='Proveedor' value={draft.supplierName} onChange={(e) => setDraft({ ...draft, supplierName: e.currentTarget.value })} />
          <TextInput label='NIT, sin dígito de verificación' inputMode='numeric' value={draft.supplierNit} onChange={(e) => setDraft({ ...draft, supplierNit: e.currentTarget.value.replace(/\D/g, '') })} />
          <TextInput label='Número de factura' value={draft.documentNumber} onChange={(e) => setDraft({ ...draft, documentNumber: e.currentTarget.value })} />
          <TextInput label='Fecha de la factura' type='date' value={draft.issueDate} onChange={(e) => setDraft({ ...draft, issueDate: e.currentTarget.value })} />
          <TextInput label='Ciudad' value={draft.city} onChange={(e) => setDraft({ ...draft, city: e.currentTarget.value })} />
          <NumberInput label='Total de la factura' value={draft.total} min={0} thousandSeparator='.' decimalSeparator=',' onChange={(v) => setDraft({ ...draft, total: Number(v) || 0 })} />
        </SimpleGrid>
        {draft.lines.map((line, i) => (
          <Paper key={i} withBorder radius='md' p='sm'>
            <Group justify='space-between' mb='xs'>
              <Text fw={600} size='sm'>{line.description || `Línea ${i + 1}`}</Text>
              <ActionIcon variant='subtle' color='red' aria-label={`Quitar la línea ${i + 1}`} onClick={() => setDraft({ ...draft, lines: draft.lines.filter((_, j) => j !== i) })}>
                <IconTrash size={18} />
              </ActionIcon>
            </Group>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='sm'>
              <Select
                label='Concepto' searchable nothingFoundMessage='Sin coincidencias'
                data={catalog.concepts.map((c) => ({ value: c.code, label: `${c.name} (${c.code})` }))}
                value={line.conceptCode || null} onChange={(v) => setLine(i, { conceptCode: v ?? '' })}
              />
              <Select
                label='Centro de costo' searchable nothingFoundMessage='Sin coincidencias'
                data={catalog.costCenters.map((c) => ({ value: c.code, label: `${c.code} · ${c.name}` }))}
                value={line.costCenter || null} onChange={(v) => setLine(i, { costCenter: v ?? '' })}
              />
              <Select
                label='Impuesto' searchable nothingFoundMessage='Sin coincidencias'
                data={catalog.taxCodes.map((t) => ({ value: t.code, label: `${t.name} (${t.rate} %)` }))}
                value={line.taxCode || null} onChange={(v) => setTax(i, v ?? '')}
              />
              <NumberInput label='Base' value={line.base} min={0} thousandSeparator='.' decimalSeparator=',' onChange={(v) => setLine(i, { base: Number(v) || 0 })} />
              <NumberInput label='Valor del impuesto' value={line.tax} min={0} thousandSeparator='.' decimalSeparator=',' onChange={(v) => setLine(i, { tax: Number(v) || 0 })} />
            </SimpleGrid>
          </Paper>
        ))}
        <Button variant='subtle' onClick={addLine}>Agregar línea</Button>
        <Group justify='space-between'>
          <Text size='sm'>Líneas: <b>{money(linesTotal(draft))}</b> de {money(draft.total)}</Text>
          <Group gap='xs'>
            <Button variant='default' onClick={onClose}>Cancelar</Button>
            <Button onClick={() => onSave({ ...draft, readable: true })}>Guardar</Button>
          </Group>
        </Group>
      </Stack>
    </Paper>
  );
}

/**
 * In the task of accounting: an agent reads the invoices that came with the request. What it reads without doubts goes
 * directly to `onReady`. With doubts, the person corrects them first.
 */
export default function InvoiceReader({ requestId, agentCode, columns, autoStart, onReady }: {
  requestId: number;
  /** Agent of accounting that reads for everybody. Without it, the person chooses one of theirs. */
  agentCode: string | null;
  columns: TableColumn[];
  autoStart: boolean;
  /** Saves the rows and creates the draft. */
  onReady: (rows: TableRow[]) => Promise<void>;
}) {
  const [catalog, setCatalog] = useState<LegalizationCatalog | null>(null);
  const [agents, setAgents] = useState<ChatAgent[] | null>(null);
  const [agentId, setAgentId] = useState<string | null>(null);
  const [invoices, setInvoices] = useState<ReadInvoice[]>([]);
  const [recorded, setRecorded] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<number | null>(null);
  const [step, setStep] = useState<{ text: string; done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  /** Looks the invoices up in SAP: which ones are already recorded, and what is known of their suppliers. */
  const lookUp = async (list: ReadInvoice[]): Promise<{ recorded: Record<string, string>; suppliers: Record<string, SupplierFacts> }> => {
    const response = await fetch('/api/legalizations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, invoices: list.map(({ supplierNit, documentNumber }) => ({ supplierNit, documentNumber })) }),
    }).catch(() => null);
    const data = response?.ok ? await response.json().catch(() => null) : null;
    if (!data) throw new Error('No se pudo revisar en SAP si las facturas ya están registradas.');
    return { recorded: data.recorded ?? {}, suppliers: data.suppliers ?? {} };
  };

  const read = async (agent: ChatAgent) => {
    const controller = new AbortController();
    const { signal } = controller;
    abortRef.current = controller;
    setError(null);
    setInvoices([]);
    setEditing(null);
    localStorage.setItem(AGENT_KEY, agent.code);
    reading.add(requestId);
    // Closed in the middle: opening the task again starts over.
    signal.addEventListener('abort', () => reading.delete(requestId), { once: true });
    try {
      setStep({ text: 'Consultando SAP y los archivos de la solicitud', done: 0, total: 0 });
      const [sap, files] = await Promise.all([
        fetch(`/api/legalizations?requestId=${requestId}`, { cache: 'no-store', signal }),
        loadInvoiceFiles(requestId, signal),
      ]);
      const data = (await sap.json().catch(() => ({}))) as { catalog?: LegalizationCatalog; history?: PersonHistory; error?: string };
      if (!sap.ok || !data.catalog) throw new Error(data.error || 'No se pudo consultar SAP. Intenta de nuevo.');
      if (!files.length) throw new Error('La solicitud no tiene facturas adjuntas en PDF, Word o imagen.');
      const heavy = files.find((f) => f.size > MAX_FILE_BYTES);
      if (heavy) throw new Error(`El archivo ${heavy.name} pesa más de 6 MB. Adjunta una versión más liviana.`);
      const person = data.history ?? NO_HISTORY;
      const progress = (done: number) => setStep({ text: `${agent.displayName} está leyendo las facturas`, done, total: files.length });
      progress(0);
      const result = await readInvoicesWithAgent({ agent, files, catalog: data.catalog, costCenter: '', person, signal, onProgress: progress });
      if (!result.length) throw new Error(`${agent.displayName} no encontró facturas en los archivos.`);
      const known = await lookUp(result);
      const complete = fillGaps(result, person, known.suppliers, data.catalog);
      signal.throwIfAborted();
      setCatalog(data.catalog);
      setRecorded(known.recorded);
      setInvoices(complete);
      if (complete.every((i) => !blockingIssues(i, complete, data.catalog!, known.recorded).length)) await send(complete, data.catalog);
    } catch (e) {
      if (!signal.aborted) setError((e as Error).message || 'No se pudieron leer las facturas.');
    } finally {
      if (!signal.aborted) {
        reading.delete(requestId);
        localStorage.setItem(`${DONE_KEY}${requestId}`, '1');
        setStep(null);
      }
    }
  };

  const send = async (list: ReadInvoice[], codes: LegalizationCatalog) => {
    setError(null);
    setStep({ text: 'Creando el borrador en SAP', done: 0, total: 0 });
    try {
      await onReady(tableRowsFromInvoices(list, columns, codes));
    } catch (e) {
      setError((e as Error).message || 'No se pudo crear el borrador. Intenta de nuevo.');
    } finally {
      setStep(null);
    }
  };

  // The agents of the person. It starts by itself until a reading ends, well or with an error: after that, the person decides.
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    fetch('/api/chat/access', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}))
      .then((access: { canUseChat?: boolean; agents?: ChatAgent[] }) => {
        if (!current) return;
        const mine = access.canUseChat ? (access.agents ?? []) : [];
        const available = agentCode ? mine.filter((a) => a.code === agentCode) : mine;
        const last = localStorage.getItem(AGENT_KEY);
        const chosen = available.find((a) => a.code === last) ?? available[0];
        setAgents(available);
        setAgentId(chosen ? String(chosen.idAgent) : null);
        if (chosen && autoStart && !reading.has(requestId) && !localStorage.getItem(`${DONE_KEY}${requestId}`)) timer = setTimeout(() => void readRef.current(chosen), AUTO_START_MS);
      });
    return () => {
      current = false;
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [requestId, agentCode, autoStart]);

  const reviewed = useMemo(
    () => (catalog ? invoices.map((invoice) => ({ invoice, blocking: blockingIssues(invoice, invoices, catalog, recorded), missingSupplier: invoice.supplierRegistered === false })) : []),
    [invoices, catalog, recorded]
  );
  const pending = reviewed.filter((r) => r.blocking.length > 0).length;
  const total = invoices.reduce((sum, i) => sum + linesTotal(i), 0);
  const agent = agents?.find((a) => String(a.idAgent) === agentId) ?? null;

  if (step) {
    return (
      <Box mt='sm' data-testid='invoice-reader'>
        <Text size='sm'>
          {step.text}
          {step.total > 0 && `: ${step.done} de ${step.total}`}. No cierres esta página.
        </Text>
        <Progress value={step.done ? (step.done / step.total) * 100 : 100} animated mt={6} />
      </Box>
    );
  }

  return (
    <Stack gap='sm' mt='sm' data-testid='invoice-reader'>
      {error && <Alert color='red' p='xs'>{error}</Alert>}
      {agents?.length === 0 && (
        <Alert color='orange' p='xs'>{agentCode ? 'No tienes asignado el asistente de Contabilidad que lee las facturas. Pídelo a Tecnología.' : 'No tienes asistentes asignados para leer las facturas. Pídelo a Tecnología.'}</Alert>
      )}

      {reviewed.map(({ invoice, blocking, missingSupplier }, i) =>
        editing === i && catalog ? (
          <EditInvoice
            key={i} invoice={invoice} catalog={catalog} onClose={() => setEditing(null)}
            onSave={(next) => {
              const list = invoices.map((x, j) => (j === i ? next : x));
              setInvoices(list);
              setEditing(null);
              if (invoiceKey(next) === invoiceKey(invoice)) return;
              lookUp(list)
                .then((known) => {
                  setRecorded(known.recorded);
                  setInvoices((now) => fillGaps(now, NO_HISTORY, known.suppliers, catalog));
                })
                .catch((e: Error) => setError(e.message));
            }}
          />
        ) : (
          <Paper key={i} withBorder radius='md' p='sm'>
            <Group justify='space-between' wrap='nowrap' align='flex-start'>
              <div style={{ minWidth: 0 }}>
                <Text fw={600} style={{ overflowWrap: 'anywhere' }}>{invoice.supplierName || 'Proveedor sin identificar'}</Text>
                <Text size='sm' c='dimmed' style={{ overflowWrap: 'anywhere' }}>
                  {[invoice.documentNumber || 'Sin número', invoice.issueDate, invoice.supplierNit && `NIT ${invoice.supplierNit}`].filter(Boolean).join(' · ')}
                </Text>
              </div>
              <Group gap={4} wrap='nowrap'>
                <Text fw={600}>{money(invoice.total)}</Text>
                <ActionIcon variant='subtle' size='lg' aria-label={`Corregir la factura ${invoice.documentNumber}`} onClick={() => setEditing(i)}>
                  <IconPencil size={18} />
                </ActionIcon>
              </Group>
            </Group>
            {invoice.lines.map((line, j) => (
              <Group key={j} justify='space-between' gap='xs' mt={4}>
                <Text size='sm'>{catalog?.concepts.find((c) => c.code === line.conceptCode)?.name ?? 'Sin concepto'}</Text>
                <Text size='sm' c='dimmed'>
                  {money(line.base)} + {catalog?.taxCodes.find((t) => t.code === line.taxCode)?.name ?? 'sin código'} {money(line.tax)} = {money(lineTotal(line))}
                </Text>
              </Group>
            ))}
            {blocking.length > 0
              ? <Alert color='yellow' mt='xs' p='xs'>{[...new Set(blocking)].map((t) => <Text key={t} size='sm'>{t}</Text>)}</Alert>
              : <Badge color={missingSupplier ? 'orange' : 'green'} variant='light' mt='xs' leftSection={missingSupplier ? undefined : <IconCheck size={12} />}>{missingSupplier ? 'Proveedor por crear' : 'Leída'}</Badge>}
            {[...new Set(invoice.lines.map((l) => l.reason))].filter((t) => t && !blocking.includes(t)).map((t) => <Text key={t} size='sm' c='dimmed' mt={4}>{t}</Text>)}
            {invoice.note && <Text size='sm' mt='xs'>Nota del agente: {invoice.note}</Text>}
          </Paper>
        )
      )}

      {reviewed.length > 0 && catalog && (
        <Group justify='space-between'>
          <Text size='sm'>Total {money(total)}{pending > 0 ? ` · ${pending} por revisar` : ''}</Text>
          <Button disabled={editing !== null} onClick={() => void send(invoices, catalog)}>Guardar y crear borrador</Button>
        </Group>
      )}

      {agents !== null && agents.length > 0 && (
        <Group align='flex-end' gap='sm'>
          {!agentCode && agents.length > 1 && (
            <Select
              label='Asistente que lee' allowDeselect={false} searchable nothingFoundMessage='Sin coincidencias' style={{ flex: '1 1 12rem' }}
              leftSection={<IconRobot size={16} />} data={agents.map((a) => ({ value: String(a.idAgent), label: a.displayName }))} value={agentId} onChange={setAgentId}
            />
          )}
          <Button variant={reviewed.length ? 'default' : 'filled'} leftSection={<IconSparkles size={16} />} disabled={!agent} onClick={() => agent && void read(agent)}>
            {reviewed.length || error ? 'Leer de nuevo' : 'Leer facturas'}
          </Button>
        </Group>
      )}
    </Stack>
  );
}
