'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Group,
  Image,
  Loader,
  Modal,
  NumberInput,
  Paper,
  Progress,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconCamera,
  IconCheck,
  IconDownload,
  IconFileText,
  IconFileUpload,
  IconPencil,
  IconRobot,
  IconTrash,
} from '@tabler/icons-react';
import { RequestsHeader, RequestsPage } from '../../../../components/request-general/list/RequestListUi';
import { downloadWorkbook } from '../../../../lib/dashboard/excel/excelHelpers';
import { readInvoicesWithAgent, shrinkPhoto, type ChatAgent } from '../../../../lib/legalizations/agentReader';
import {
  ACCEPTED_FILES,
  invoiceIssues,
  invoiceKey,
  isAcceptedInvoiceFile,
  lineIssues,
  linesTotal,
  lineTotal,
  type InvoiceLine,
  type LegalizationCatalog,
  type ReadInvoice,
} from '../../../../lib/legalizations/invoiceReading';

const MAX_FILES = 20;
const MAX_FILE_BYTES = 6 * 1024 * 1024;
const AGENT_KEY = 'legalizations-agent';
const TABLE_COLUMNS = [
  { label: 'Concepto' }, { label: 'Cuenta' }, { label: 'C. costo' }, { label: 'Base', amount: true },
  { label: 'Impuesto' }, { label: 'Valor', amount: true }, { label: 'Total', amount: true }, { label: 'Estado' },
];

const money = (n: number) => `$${Math.round(n).toLocaleString('es-CO')}`;
const isPhoto = (f: File) => f.type.startsWith('image/');

interface Company {
  idCompany: number;
  companyName: string;
}

/** Two photos of a phone may have the same name: the agent needs to tell them apart. */
function uniqueName(file: File, taken: Set<string>): File {
  if (!taken.has(file.name)) return file;
  const dot = file.name.lastIndexOf('.');
  const [base, extension] = dot > 0 ? [file.name.slice(0, dot), file.name.slice(dot)] : [file.name, ''];
  let n = 2;
  while (taken.has(`${base}-${n}${extension}`)) n++;
  return new File([file], `${base}-${n}${extension}`, { type: file.type });
}

function PhotoCheck({ file, onUse, onRepeat, onClose }: { file: File | null; onUse: () => void; onRepeat: () => void; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return setUrl(null);
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return (
    <Modal opened={file !== null} onClose={onClose} title='¿Se lee bien?' centered>
      <Stack gap='sm'>
        {url && <Image src={url} alt='Foto de la factura' mah='50vh' fit='contain' radius='md' bg='dark.7' />}
        <Text size='sm'>Revisa que se vea la factura completa y que se lean el NIT, el número, los impuestos y el total.</Text>
        <Button size='md' onClick={onUse}>Usar esta foto</Button>
        <Button size='md' variant='default' onClick={onRepeat}>Repetir foto</Button>
      </Stack>
    </Modal>
  );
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
    <Modal opened onClose={onClose} title='Corregir factura' size='lg'>
      <Stack gap='sm'>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='sm'>
          <TextInput label='Proveedor' value={draft.supplierName} onChange={(e) => setDraft({ ...draft, supplierName: e.currentTarget.value })} />
          <TextInput label='NIT, sin dígito de verificación' inputMode='numeric' value={draft.supplierNit} onChange={(e) => setDraft({ ...draft, supplierNit: e.currentTarget.value.replace(/\D/g, '') })} />
          <TextInput label='Número de factura' value={draft.documentNumber} onChange={(e) => setDraft({ ...draft, documentNumber: e.currentTarget.value })} />
          <TextInput label='Fecha de la factura' type='date' value={draft.issueDate} onChange={(e) => setDraft({ ...draft, issueDate: e.currentTarget.value })} />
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
          <Button onClick={() => onSave({ ...draft, readable: true })}>Guardar</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function EntryCard({ icon, title, hint, primary, disabled, onClick }: {
  icon: ReactNode; title: string; hint: string; primary?: boolean; disabled: boolean; onClick: () => void;
}) {
  return (
    <Button
      h='auto' py='md' px='lg' radius='lg' variant={primary ? 'filled' : 'default'} disabled={disabled} onClick={onClick}
      justify='flex-start' leftSection={icon} styles={{ label: { whiteSpace: 'normal', textAlign: 'left' } }}
    >
      <span>
        <Text span fw={700} display='block'>{title}</Text>
        <Text span size='sm' fw={400} display='block'>{hint}</Text>
      </span>
    </Button>
  );
}

export default function LegalizationsPage() {
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<LegalizationCatalog | null>(null);
  const [agents, setAgents] = useState<ChatAgent[]>([]);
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
    void (async () => {
      try {
        const [own, chat] = await Promise.all([
          fetch('/api/legalizations', { cache: 'no-store' }),
          fetch('/api/chat/access', { cache: 'no-store' }).catch(() => null),
        ]);
        const data = await own.json().catch(() => ({}));
        if (!own.ok) throw new Error(data.error);
        const list = (data.companies ?? []) as Company[];
        setCompanies(list);
        setCompanyId(list[0] ? String(list[0].idCompany) : null);
        const access = chat?.ok ? await chat.json().catch(() => ({})) : {};
        const available = (access.canUseChat ? (access.agents ?? []) : []) as ChatAgent[];
        setAgents(available);
        const last = localStorage.getItem(AGENT_KEY);
        const chosen = available.find((a) => a.code === last) ?? available[0];
        setAgentId(chosen ? String(chosen.idAgent) : null);
      } catch {
        setCompanies([]);
        setError('No se pudo abrir la pantalla. Recarga la página.');
      }
    })();
  }, []);

  useEffect(() => {
    if (!companyId) return;
    const controller = new AbortController();
    setCatalog(null);
    setCostCenter(null);
    setInvoices([]);
    setRecorded({});
    setError(null);
    fetch(`/api/legalizations?companyId=${companyId}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.catalog) throw new Error(data.error);
        setCatalog(data.catalog);
      })
      .catch((e: Error) => {
        if (!controller.signal.aborted) setError(e.message || 'No se pudo consultar SAP. Intenta de nuevo.');
      });
    return () => controller.abort();
  }, [companyId]);

  const addFiles = async (incoming: File[]) => {
    setError(null);
    const accepted = incoming.filter((f) => isAcceptedInvoiceFile(f.name));
    const ready = await Promise.all(accepted.map(shrinkPhoto));
    const small = ready.filter((f) => f.size <= MAX_FILE_BYTES);
    const next = [...files];
    const taken = new Set(next.map((f) => f.name));
    for (const file of small.slice(0, MAX_FILES - files.length)) {
      const named = uniqueName(file, taken);
      taken.add(named.name);
      next.push(named);
    }
    setFiles(next);
    if (accepted.length < incoming.length) setError('Solo se aceptan PDF, Word (.docx) e imágenes.');
    else if (small.length < ready.length) setError('Cada archivo puede pesar máximo 6 MB.');
    else if (small.length > MAX_FILES - files.length) setError(`Puedes agregar máximo ${MAX_FILES} archivos.`);
  };

  const checkRecorded = async (list: ReadInvoice[]) => {
    const response = await fetch('/api/legalizations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyId: Number(companyId),
        invoices: list.map(({ supplierNit, documentNumber }) => ({ supplierNit, documentNumber })),
      }),
    }).catch(() => null);
    const data = response?.ok ? await response.json().catch(() => ({})) : null;
    setRecorded(data?.recorded ?? {});
    if (!data) setError('No se pudo revisar en SAP si las facturas ya están registradas.');
  };

  const agent = agents.find((a) => String(a.idAgent) === agentId) ?? null;

  const read = async () => {
    if (!agent || !catalog || !files.length) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setInvoices([]);
    setRecorded({});
    setReading({ done: 0, total: files.length });
    localStorage.setItem(AGENT_KEY, agent.code);
    try {
      const result = await readInvoicesWithAgent({
        agent, files, catalog, costCenter: costCenter ?? '', signal: controller.signal,
        onProgress: (done) => setReading({ done, total: files.length }),
      });
      setInvoices(result);
      if (!result.length) setError(`${agent.displayName} no encontró facturas en los archivos.`);
      else await checkRecorded(result);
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
            issues: invoiceIssues(invoice, invoices, catalog, recorded),
            lines: invoice.lines.map((line) => ({ line, issues: lineIssues(line, catalog) })),
          }))
        : [],
    [invoices, catalog, recorded]
  );
  const pending = reviewed.reduce((n, r) => n + r.issues.length + r.lines.reduce((m, l) => m + l.issues.length, 0), 0);
  const total = invoices.reduce((sum, i) => sum + linesTotal(i), 0);
  const conceptOf = (code: string) => catalog?.concepts.find((c) => c.code === code);
  const taxOf = (code: string) => catalog?.taxCodes.find((t) => t.code === code);

  const exportToExcel = async () => {
    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Legalización');
    sheet.columns = [
      { header: 'Fecha', key: 'date', width: 12 }, { header: 'NIT', key: 'nit', width: 14 },
      { header: 'Proveedor', key: 'supplier', width: 34 }, { header: 'Factura', key: 'document', width: 18 },
      { header: 'Concepto', key: 'concept', width: 14 }, { header: 'Nombre del concepto', key: 'conceptName', width: 38 },
      { header: 'Cuenta', key: 'account', width: 12 }, { header: 'Centro de costo', key: 'center', width: 14 },
      { header: 'Base', key: 'base', width: 14 }, { header: 'Código de impuesto', key: 'taxCode', width: 18 },
      { header: 'Impuesto', key: 'tax', width: 14 }, { header: 'Total', key: 'total', width: 14 },
      { header: 'Por revisar', key: 'issues', width: 60 }, { header: 'Archivo', key: 'file', width: 34 },
    ];
    for (const { invoice, issues, lines } of reviewed) {
      for (const { line, issues: own } of lines) {
        sheet.addRow({
          date: invoice.issueDate, nit: invoice.supplierNit, supplier: invoice.supplierName, document: invoice.documentNumber,
          concept: line.conceptCode, conceptName: conceptOf(line.conceptCode)?.name ?? '', account: conceptOf(line.conceptCode)?.account ?? '',
          center: line.costCenter, base: line.base, taxCode: line.taxCode, tax: line.tax, total: lineTotal(line),
          issues: [...issues, ...own].join(' '), file: invoice.fileName,
        });
      }
    }
    sheet.getRow(1).font = { bold: true };
    for (const key of ['base', 'tax', 'total']) sheet.getColumn(key).numFmt = '#,##0';
    await downloadWorkbook(workbook, 'Legalizacion para revisar.xlsx');
  };

  if (!companies) {
    return <RequestsPage><Group justify='center' py='xl'><Loader size='sm' /><Text c='dimmed'>Cargando...</Text></Group></RequestsPage>;
  }

  const busy = reading !== null;
  const blocked = busy || !catalog || files.length >= MAX_FILES;

  return (
    <RequestsPage>
      <RequestsHeader
        crumbs={[{ title: 'Procesos', href: '/process' }, { title: 'Proceso financiero' }, { title: 'Legalizaciones' }]}
        title='Legalizaciones de gastos'
        subtitle='Sube o fotografía tus facturas y un agente llena los datos'
      />
      <Alert color='blue' radius='lg' title='Versión de prueba'>
        Aquí solo se leen y revisan facturas. Nada se guarda en SAP ni crea una solicitud de pago.
      </Alert>
      {companies.length === 0 && !error && (
        <Alert color='yellow' radius='lg' mt='md' icon={<IconAlertCircle size={20} />}>No tienes empresas habilitadas para Legalizaciones.</Alert>
      )}
      {error && (
        <Alert color='red' radius='lg' mt='md' icon={<IconAlertCircle size={20} />} withCloseButton closeButtonLabel='Cerrar' onClose={() => setError(null)}>{error}</Alert>
      )}

      {companies.length > 0 && (
        <Card withBorder radius='lg' mt='md'>
          <SimpleGrid cols={{ base: 1, sm: 3 }}>
            <Select
              label='Empresa' allowDeselect={false} disabled={busy}
              data={companies.map((c) => ({ value: String(c.idCompany), label: c.companyName }))}
              value={companyId} onChange={setCompanyId}
            />
            <Select
              label='Centro de costo' placeholder={catalog ? 'Según el historial' : 'Consultando SAP...'} clearable searchable
              disabled={busy || !catalog} nothingFoundMessage='Sin coincidencias'
              data={(catalog?.costCenters ?? []).map((c) => ({ value: c.code, label: `${c.code} · ${c.name}` }))}
              value={costCenter} onChange={setCostCenter}
            />
            <Select
              label='Agente que lee' placeholder='No tienes agentes asignados' allowDeselect={false} searchable
              disabled={busy || !agents.length} leftSection={<IconRobot size={16} />} nothingFoundMessage='Sin coincidencias'
              data={agents.map((a) => ({ value: String(a.idAgent), label: a.displayName }))}
              value={agentId} onChange={setAgentId}
            />
          </SimpleGrid>

          <SimpleGrid cols={{ base: 1, sm: 2 }} mt='md'>
            <EntryCard primary icon={<IconCamera size={30} />} title='Tomar foto' hint='Para facturas en papel. En el celular abre la cámara.' disabled={blocked} onClick={() => cameraRef.current?.click()} />
            <EntryCard icon={<IconFileUpload size={30} />} title='Subir archivos' hint='PDF, Word o fotos que ya tengas.' disabled={blocked} onClick={() => filesRef.current?.click()} />
          </SimpleGrid>
          <input
            ref={cameraRef} type='file' accept='image/*' capture='environment' hidden
            onChange={(e) => { setPhoto(e.currentTarget.files?.[0] ?? null); e.currentTarget.value = ''; }}
          />
          <input
            ref={filesRef} type='file' accept={ACCEPTED_FILES} multiple hidden
            onChange={(e) => { const picked = [...(e.currentTarget.files ?? [])]; e.currentTarget.value = ''; void addFiles(picked); }}
          />

          {files.length > 0 && (
            <Stack gap='xs' mt='md'>
              {files.map((file, i) => (
                <Paper key={file.name} withBorder radius='md' px='sm' py={6}>
                  <Group justify='space-between' wrap='nowrap'>
                    <Group gap='xs' wrap='nowrap' style={{ minWidth: 0 }}>
                      {isPhoto(file) ? <IconCamera size={18} /> : <IconFileText size={18} />}
                      <Text size='sm' truncate>{file.name}</Text>
                    </Group>
                    <ActionIcon variant='subtle' color='gray' size='lg' disabled={busy} aria-label={`Quitar ${file.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                      <IconTrash size={18} />
                    </ActionIcon>
                  </Group>
                </Paper>
              ))}
              {reading ? (
                <Box>
                  <Group justify='space-between'>
                    <Text size='sm'>{agent?.displayName} está leyendo: {reading.done} de {reading.total}</Text>
                    <Button variant='subtle' size='compact-sm' onClick={() => abortRef.current?.abort()}>Cancelar</Button>
                  </Group>
                  <Progress value={reading.done ? (reading.done / reading.total) * 100 : 100} animated mt={4} />
                </Box>
              ) : (
                <Button size='md' disabled={!agent || !catalog} onClick={() => void read()}>
                  Leer {files.length === 1 ? 'el archivo' : `${files.length} archivos`}{agent ? ` con ${agent.displayName}` : ''}
                </Button>
              )}
            </Stack>
          )}
        </Card>
      )}

      {reviewed.length > 0 && (
        <Card withBorder radius='lg' mt='md'>
          <Stack gap='md'>
            {reviewed.map(({ invoice, issues, lines }, i) => (
              <Paper key={i} withBorder radius='md' p='md'>
                <Group justify='space-between' wrap='nowrap' align='flex-start'>
                  <div style={{ minWidth: 0 }}>
                    <Text fw={700} style={{ overflowWrap: 'anywhere' }}>{invoice.supplierName || 'Proveedor sin identificar'}</Text>
                    <Text size='sm' c='dimmed' style={{ overflowWrap: 'anywhere' }}>
                      {[invoice.documentNumber || 'Sin número', invoice.issueDate, invoice.supplierNit && `NIT ${invoice.supplierNit}`].filter(Boolean).join(' · ')}
                    </Text>
                  </div>
                  <Group gap={4} wrap='nowrap'>
                    <Text fw={700}>{money(invoice.total)}</Text>
                    <ActionIcon variant='subtle' size='lg' aria-label={`Corregir la factura ${invoice.documentNumber}`} onClick={() => setEditing(i)}>
                      <IconPencil size={18} />
                    </ActionIcon>
                  </Group>
                </Group>
                {issues.length > 0 && (
                  <Alert color='yellow' mt='xs' p='xs'>{issues.map((t) => <Text key={t} size='sm'>{t}</Text>)}</Alert>
                )}
                {invoice.note && <Text size='sm' mt='xs'>Nota del agente: {invoice.note}</Text>}
                <Box visibleFrom='sm' mt='xs'>
                  <Table>
                    <Table.Thead>
                      <Table.Tr>
                        {TABLE_COLUMNS.map((c) => <Table.Th key={c.label} ta={c.amount ? 'right' : undefined}>{c.label}</Table.Th>)}
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {lines.map(({ line, issues: own }, j) => (
                        <Table.Tr key={j}>
                          <Table.Td>{conceptOf(line.conceptCode)?.name ?? '-'}<Text size='xs' c='dimmed'>{line.conceptCode}</Text></Table.Td>
                          <Table.Td>{conceptOf(line.conceptCode)?.account || '-'}</Table.Td>
                          <Table.Td>{line.costCenter || '-'}</Table.Td>
                          <Table.Td ta='right'>{money(line.base)}</Table.Td>
                          <Table.Td>{taxOf(line.taxCode)?.name ?? '-'}</Table.Td>
                          <Table.Td ta='right'>{money(line.tax)}</Table.Td>
                          <Table.Td ta='right'>{money(lineTotal(line))}</Table.Td>
                          <Table.Td>{own.length ? <Text size='sm' c='yellow.9'>{own.join(' ')}</Text> : <Badge color='green' variant='light'>Leída</Badge>}</Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Box>
                <Stack hiddenFrom='sm' gap='xs' mt='xs'>
                  {lines.map(({ line, issues: own }, j) => (
                    <Box key={j} style={{ borderTop: '1px solid var(--mantine-color-default-border)' }} pt='xs'>
                      <Text size='sm'>{conceptOf(line.conceptCode)?.name ?? 'Sin concepto'}</Text>
                      <Group justify='space-between' gap='xs'>
                        <Text size='sm' c='dimmed'>Base {money(line.base)}</Text>
                        <Text size='sm' c='dimmed'>{taxOf(line.taxCode)?.name ?? 'Sin impuesto'}: {money(line.tax)}</Text>
                      </Group>
                      {own.map((t) => <Text key={t} size='sm' c='yellow.9'>{t}</Text>)}
                    </Box>
                  ))}
                </Stack>
              </Paper>
            ))}
            <Group justify='space-between'>
              <div>
                <Text fw={700} size='lg'>Total {money(total)}</Text>
                {pending === 0
                  ? <Group gap={4}><IconCheck size={16} color='var(--mantine-color-green-7)' /><Text size='sm'>Sin pendientes</Text></Group>
                  : <Text size='sm'>{pending === 1 ? '1 punto por revisar' : `${pending} puntos por revisar`}</Text>}
              </div>
              <Button variant='default' leftSection={<IconDownload size={16} />} onClick={() => void exportToExcel()}>Descargar Excel</Button>
            </Group>
          </Stack>
        </Card>
      )}

      <PhotoCheck
        file={photo}
        onUse={() => { if (photo) void addFiles([photo]); setPhoto(null); }}
        onRepeat={() => { setPhoto(null); cameraRef.current?.click(); }}
        onClose={() => setPhoto(null)}
      />
      {editing !== null && catalog && invoices[editing] && (
        <EditInvoice
          invoice={invoices[editing]} catalog={catalog} onClose={() => setEditing(null)}
          onSave={(next) => {
            const list = invoices.map((x, j) => (j === editing ? next : x));
            const identityChanged = invoiceKey(next) !== invoiceKey(invoices[editing]);
            setInvoices(list);
            setEditing(null);
            if (identityChanged) void checkRecorded(list);
          }}
        />
      )}
    </RequestsPage>
  );
}
