'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Image,
  NumberInput,
  Paper,
  Progress,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { IconCamera, IconCheck, IconFileText, IconFileUpload, IconPencil, IconRobot, IconSparkles, IconTrash } from '@tabler/icons-react';
import { readInvoicesWithAgent, shrinkPhoto, type ChatAgent } from '../../lib/legalizations/agentReader';
import {
  ACCEPTED_FILES,
  NO_HISTORY,
  fillGaps,
  invoiceIssues,
  invoiceKey,
  isAcceptedInvoiceFile,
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

const MAX_FILES = 20;
const MAX_FILE_BYTES = 6 * 1024 * 1024;
const AGENT_KEY = 'legalizations-agent';

const money = (n: number) => `$${Math.round(n).toLocaleString('es-CO')}`;
const isPhoto = (f: File) => f.type.startsWith('image/');

/** Two photos of a phone may have the same name: the agent needs to tell them apart. */
function uniqueName(file: File, taken: Set<string>): File {
  if (!taken.has(file.name)) return file;
  const dot = file.name.lastIndexOf('.');
  const [base, extension] = dot > 0 ? [file.name.slice(0, dot), file.name.slice(dot)] : [file.name, ''];
  let n = 2;
  while (taken.has(`${base}-${n}${extension}`)) n++;
  return new File([file], `${base}-${n}${extension}`, { type: file.type });
}

function PhotoPreview({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url ? <Image src={url} alt='Foto de la factura' mah='50vh' fit='contain' radius='md' bg='dark.7' /> : null;
}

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
 * Inside the request form, above the legalization table: an agent of the person reads the invoices and fills
 * the table. It only shows for the companies of the pilot. Nothing here writes to SAP or changes the request flow.
 */
export default function InvoiceReader({ companyId, creditor, columns, rows, onRows, files: attached, onFiles }: {
  companyId: number;
  /** SAP code of the person who is refunded: their previous legalizations predict the cost center and the concept. */
  creditor: string;
  columns: TableColumn[];
  rows: TableRow[];
  onRows: (rows: TableRow[]) => void;
  /** Invoices already used: they travel with the request as supports. */
  files: File[];
  onFiles: (files: File[]) => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const [catalog, setCatalog] = useState<LegalizationCatalog | null>(null);
  const [agents, setAgents] = useState<ChatAgent[] | null>(null);
  const [agentId, setAgentId] = useState<string | null>(null);
  const [costCenter, setCostCenter] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [photo, setPhoto] = useState<File | null>(null);
  const [invoices, setInvoices] = useState<ReadInvoice[]>([]);
  const [recorded, setRecorded] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<number | null>(null);
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/legalizations', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled) setEnabled(((d?.companies ?? []) as { idCompany: number }[]).some((c) => c.idCompany === companyId));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  const start = async () => {
    setOpen(true);
    setError(null);
    if (catalog && agents) return;
    try {
      const [sap, chat] = await Promise.all([
        fetch(`/api/legalizations?companyId=${companyId}`, { cache: 'no-store' }),
        fetch('/api/chat/access', { cache: 'no-store' }),
      ]);
      const data = await sap.json().catch(() => ({}));
      if (!sap.ok || !data.catalog) throw new Error(data.error || 'No se pudo consultar SAP. Intente de nuevo.');
      const access = chat.ok ? await chat.json().catch(() => ({})) : {};
      const available = (access.canUseChat ? (access.agents ?? []) : []) as ChatAgent[];
      const last = localStorage.getItem(AGENT_KEY);
      const chosen = available.find((a) => a.code === last) ?? available[0];
      setCatalog(data.catalog);
      setAgents(available);
      setAgentId(chosen ? String(chosen.idAgent) : null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const addFiles = async (incoming: File[]) => {
    setError(null);
    const accepted = incoming.filter((f) => isAcceptedInvoiceFile(f.name));
    const ready = await Promise.all(accepted.map(shrinkPhoto));
    const small = ready.filter((f) => f.size <= MAX_FILE_BYTES);
    const next = [...files];
    const taken = new Set([...attached, ...next].map((f) => f.name));
    for (const file of small.slice(0, MAX_FILES - files.length)) {
      const named = uniqueName(file, taken);
      taken.add(named.name);
      next.push(named);
    }
    setFiles(next);
    if (accepted.length < incoming.length) setError('Solo se aceptan PDF, Word (.docx) e imágenes.');
    else if (small.length < ready.length) setError('Cada archivo puede pesar máximo 6 MB.');
    else if (small.length > MAX_FILES - files.length) setError(`Puede agregar máximo ${MAX_FILES} archivos.`);
  };

  /** Looks the invoices up in SAP: which ones are already recorded, and what is known of their suppliers. */
  const checkRecorded = async (list: ReadInvoice[]): Promise<Record<string, SupplierFacts>> => {
    const response = await fetch('/api/legalizations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId, invoices: list.map(({ supplierNit, documentNumber }) => ({ supplierNit, documentNumber })) }),
    }).catch(() => null);
    const data = response?.ok ? await response.json().catch(() => ({})) : null;
    setRecorded(data?.recorded ?? {});
    if (!data) setError('No se pudo revisar en SAP si las facturas ya están registradas.');
    return data?.suppliers ?? {};
  };

  const agent = agents?.find((a) => String(a.idAgent) === agentId) ?? null;

  const read = async () => {
    if (!agent || !catalog || !files.length) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setInvoices([]);
    setRecorded({});
    setEditing(null);
    setReading({ done: 0, total: files.length });
    localStorage.setItem(AGENT_KEY, agent.code);
    try {
      const known = creditor
        ? await fetch(`/api/legalizations?companyId=${companyId}&person=${encodeURIComponent(creditor)}`, { cache: 'no-store', signal: controller.signal })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
        : null;
      const person: PersonHistory = known?.history ?? NO_HISTORY;
      const result = await readInvoicesWithAgent({
        agent, files, catalog, costCenter: costCenter ?? '', person, signal: controller.signal,
        onProgress: (done) => setReading({ done, total: files.length }),
      });
      if (!result.length) return setError(`${agent.displayName} no encontró facturas en los archivos.`);
      const suppliers = await checkRecorded(result);
      if (!controller.signal.aborted) setInvoices(fillGaps(result, person, suppliers, catalog));
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message || 'No se pudieron leer las facturas.');
    } finally {
      setReading(null);
    }
  };

  const reviewed = useMemo(
    () =>
      catalog
        ? invoices.map((invoice) => ({
            invoice,
            issues: [...invoiceIssues(invoice, invoices, catalog, recorded), ...invoice.lines.flatMap((l) => lineIssues(l, catalog))],
          }))
        : [],
    [invoices, catalog, recorded]
  );
  const pending = reviewed.filter((r) => r.issues.length > 0).length;
  const total = invoices.reduce((sum, i) => sum + linesTotal(i), 0);

  const use = () => {
    if (!catalog) return;
    onRows([...rows.filter((r) => Object.values(r).some((v) => v !== undefined && v !== null && v !== '')), ...tableRowsFromInvoices(invoices, columns, catalog)]);
    onFiles([...attached, ...files]);
    setFiles([]);
    setInvoices([]);
    setRecorded({});
    setOpen(false);
  };

  if (!enabled) return null;

  const busy = reading !== null;
  const blocked = busy || !catalog || files.length >= MAX_FILES;
  const fileRow = (file: File, onRemove: () => void) => (
    <Group key={file.name} justify='space-between' wrap='nowrap'>
      <Group gap='xs' wrap='nowrap' style={{ minWidth: 0 }}>
        {isPhoto(file) ? <IconCamera size={18} /> : <IconFileText size={18} />}
        <Text size='sm' truncate>{file.name}</Text>
      </Group>
      <ActionIcon variant='subtle' color='gray' size='lg' disabled={busy} aria-label={`Quitar ${file.name}`} onClick={onRemove}>
        <IconTrash size={18} />
      </ActionIcon>
    </Group>
  );

  return (
    <Paper withBorder radius='md' p='md' mb='md' data-testid='invoice-reader'>
      <Stack gap='sm'>
        <Group justify='space-between'>
          <div>
            <Text fw={600}>Leer facturas con un agente</Text>
            <Text size='sm' c='dimmed'>Suba o fotografíe las facturas y la tabla se llena sola.</Text>
          </div>
          {!open && <Button leftSection={<IconSparkles size={16} />} onClick={() => void start()}>{attached.length ? 'Leer más facturas' : 'Leer facturas'}</Button>}
        </Group>

        {attached.length > 0 && (
          <Box>
            <Text size='sm' fw={500}>Se adjuntan a la solicitud</Text>
            {attached.map((f, i) => fileRow(f, () => onFiles(attached.filter((_, j) => j !== i))))}
          </Box>
        )}
        {error && <Alert color='red' p='xs'>{error}</Alert>}

        {open && (
          <>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Select
                label='Agente que lee' allowDeselect={false} searchable nothingFoundMessage='Sin coincidencias'
                placeholder={agents?.length === 0 ? 'No tiene agentes asignados' : 'Consultando...'}
                disabled={busy || !agents?.length} leftSection={<IconRobot size={16} />}
                data={(agents ?? []).map((a) => ({ value: String(a.idAgent), label: a.displayName }))}
                value={agentId} onChange={setAgentId}
              />
              <Select
                label='Centro de costo' placeholder={catalog ? 'Según el historial' : 'Consultando SAP...'} clearable searchable
                description={creditor ? undefined : 'Elija antes el Acreedor para predecirlo con sus legalizaciones anteriores.'}
                disabled={busy || !catalog} nothingFoundMessage='Sin coincidencias'
                data={(catalog?.costCenters ?? []).map((c) => ({ value: c.code, label: `${c.code} · ${c.name}` }))}
                value={costCenter} onChange={setCostCenter}
              />
            </SimpleGrid>

            {photo ? (
              <Stack gap='xs'>
                <Text fw={600}>¿Se lee bien?</Text>
                <PhotoPreview file={photo} />
                <Text size='sm'>Revise que se vea completa y que se lean el NIT, el número, los impuestos y el total.</Text>
                <Group grow>
                  <Button variant='default' onClick={() => { setPhoto(null); cameraRef.current?.click(); }}>Repetir foto</Button>
                  <Button onClick={() => { void addFiles([photo]); setPhoto(null); }}>Usar esta foto</Button>
                </Group>
              </Stack>
            ) : (
              <Group grow>
                <Button variant='light' px='xs' leftSection={<IconCamera size={18} />} disabled={blocked} onClick={() => cameraRef.current?.click()}>Tomar foto</Button>
                <Button variant='light' px='xs' leftSection={<IconFileUpload size={18} />} disabled={blocked} onClick={() => filesRef.current?.click()}>Subir archivos</Button>
              </Group>
            )}
            <input
              ref={cameraRef} type='file' accept='image/*' capture='environment' hidden
              onChange={(e) => { setPhoto(e.currentTarget.files?.[0] ?? null); e.currentTarget.value = ''; }}
            />
            <input
              ref={filesRef} type='file' accept={ACCEPTED_FILES} multiple hidden data-testid='invoice-files'
              onChange={(e) => { const picked = [...(e.currentTarget.files ?? [])]; e.currentTarget.value = ''; void addFiles(picked); }}
            />

            {files.length > 0 && <Box>{files.map((f, i) => fileRow(f, () => setFiles(files.filter((_, j) => j !== i))))}</Box>}
            {reading && (
              <Box>
                <Group justify='space-between'>
                  <Text size='sm'>{agent?.displayName} está leyendo: {reading.done} de {reading.total}</Text>
                  <Button variant='subtle' size='compact-sm' onClick={() => abortRef.current?.abort()}>Cancelar</Button>
                </Group>
                <Progress value={reading.done ? (reading.done / reading.total) * 100 : 100} animated mt={4} />
              </Box>
            )}

            {reviewed.map(({ invoice, issues }, i) =>
              editing === i && catalog ? (
                <EditInvoice
                  key={i} invoice={invoice} catalog={catalog} onClose={() => setEditing(null)}
                  onSave={(next) => {
                    const list = invoices.map((x, j) => (j === i ? next : x));
                    setInvoices(list);
                    setEditing(null);
                    if (invoiceKey(next) !== invoiceKey(invoice)) void checkRecorded(list).then((suppliers) => setInvoices((now) => fillGaps(now, NO_HISTORY, suppliers, catalog)));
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
                  {issues.length > 0
                    ? <Alert color='yellow' mt='xs' p='xs'>{[...new Set(issues)].map((t) => <Text key={t} size='sm'>{t}</Text>)}</Alert>
                    : <Badge color='green' variant='light' mt='xs' leftSection={<IconCheck size={12} />}>Leída</Badge>}
                  {[...new Set(invoice.lines.map((l) => l.reason))].filter((t) => t && !issues.includes(t)).map((t) => <Text key={t} size='sm' c='dimmed' mt={4}>{t}</Text>)}
                  {invoice.note && <Text size='sm' mt='xs'>Nota del agente: {invoice.note}</Text>}
                </Paper>
              )
            )}

            <Group justify='space-between'>
              <Button variant='subtle' color='gray' disabled={busy} onClick={() => setOpen(false)}>Cerrar</Button>
              {reviewed.length > 0 ? (
                <Group gap='sm'>
                  <Text size='sm'>Total {money(total)}{pending > 0 ? ` · ${pending} por revisar` : ''}</Text>
                  <Button disabled={editing !== null} onClick={use}>Pasar a la tabla</Button>
                </Group>
              ) : (
                <Button disabled={!agent || !catalog || !files.length || busy} onClick={() => void read()}>
                  Leer{agent ? ` con ${agent.displayName}` : ''}
                </Button>
              )}
            </Group>
          </>
        )}
      </Stack>
    </Paper>
  );
}
