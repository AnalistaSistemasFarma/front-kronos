'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type ExcelJS from 'exceljs';
import {
  ActionIcon,
  Alert,
  Button,
  FileButton,
  FileInput,
  Grid,
  Group,
  Modal,
  NativeSelect,
  NumberInput,
  Paper,
  ScrollArea,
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
  IconDownload,
  IconFileInvoice,
  IconFileSpreadsheet,
  IconFileTypePdf,
  IconHash,
  IconPlus,
  IconSend,
  IconTrash,
} from '@tabler/icons-react';
import toast from 'react-hot-toast';
import SapLookupInput from '../purchases/SapLookupInput';
import PurchaseSearchModal from '../purchases/PurchaseSearchModal';
import type { LookupOption } from '../../../../lib/purchases/lookups';
import { InvoiceAuthorizerField, InvoiceRecipients, useInvoiceAuthorizers } from './InvoiceDepartmentField';

const LOOKUP_ENDPOINT = '/api/invoices/lookup';
const SEARCH_ENDPOINT = '/api/invoices/search';
const COMMENTS_MAX = 199;
const DESCRIPTION_MAX = 199;
const DESTINATION_MAX = 100;

type Line = {
  key: number;
  ItemCode: string;
  ItemDescription: string;
  RequiredDate: string;
  Currency: string;
  TaxCode: string;
  Rate: number;
  Quantity: number | '';
  UnitPrice: number | '';
  AccountCode: string;
  CostingCode: string;
  U_Dest_compra: string; // english-check-ignore: SAP field name
};

type TextField = 'ItemCode' | 'ItemDescription' | 'RequiredDate' | 'Currency' | 'TaxCode' | 'AccountCode' | 'CostingCode' | 'U_Dest_compra';

type LookupField = 'ItemCode' | 'TaxCode' | 'AccountCode' | 'CostingCode';
type SearchKind = 'vendor' | 'item' | 'tax' | 'account' | 'costing';

const LINE_COLUMNS: { label: string; width: number; required?: boolean; right?: boolean }[] = [
  { label: 'Artículo', width: 170, required: true },
  { label: 'Descripción', width: 240, required: true },
  { label: 'Cantidad', width: 110, required: true },
  { label: 'Precio', width: 130, required: true },
  { label: 'Moneda', width: 90 },
  { label: 'IVA', width: 170, required: true },
  { label: 'Cuenta', width: 170, required: true },
  { label: 'Norma reparto', width: 170, required: true },
  { label: 'Fecha req.', width: 140 },
  { label: 'Destino', width: 160 },
  { label: 'Total', width: 120, right: true },
];

const TEMPLATE_COLUMNS: { label: string; field: TextField | 'Quantity' | 'UnitPrice'; required?: boolean }[] = [
  { label: 'Artículo', field: 'ItemCode', required: true },
  { label: 'Descripción', field: 'ItemDescription', required: true },
  { label: 'Fecha', field: 'RequiredDate' },
  { label: 'Moneda', field: 'Currency' },
  { label: 'Impuesto', field: 'TaxCode', required: true },
  { label: 'Cantidad', field: 'Quantity', required: true },
  { label: 'Precio', field: 'UnitPrice', required: true },
  { label: 'Cuenta', field: 'AccountCode', required: true },
  { label: 'Norma de reparto', field: 'CostingCode', required: true },
  { label: 'Destino', field: 'U_Dest_compra' },
];

const todayBogota = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const amount = (v: unknown, digits = 0) => num(v).toLocaleString('es-CO', { maximumFractionDigits: digits });
const isPdf = (f: File) => f.name.toLowerCase().endsWith('.pdf');

let nextKey = 1;
function newLine(fields: Partial<Line> = {}): Line {
  return {
    key: nextKey++,
    ItemCode: '',
    ItemDescription: '',
    RequiredDate: todayBogota(),
    Currency: 'COP',
    TaxCode: '',
    Rate: 0,
    Quantity: '',
    UnitPrice: '',
    AccountCode: '',
    CostingCode: '',
    U_Dest_compra: '', // english-check-ignore: SAP field name
    ...fields,
  };
}

function isBlank(line: Line): boolean {
  return (
    !line.ItemCode &&
    !line.ItemDescription &&
    !line.TaxCode &&
    !line.AccountCode &&
    !line.CostingCode &&
    !line.U_Dest_compra &&
    line.Quantity === '' &&
    line.UnitPrice === ''
  );
}

function lineAmounts(line: Line) {
  const subtotal = num(line.Quantity) * num(line.UnitPrice);
  const tax = subtotal * (num(line.Rate) / 100);
  return { subtotal, tax, total: subtotal + tax };
}

function lineProblem(line: Line, invalid: Set<string>): string | null {
  if (!line.ItemCode) return 'falta el artículo';
  if (!line.ItemDescription.trim()) return 'falta la descripción';
  if (!line.TaxCode) return 'falta el impuesto';
  if (!line.AccountCode) return 'falta la cuenta';
  if (!line.CostingCode) return 'falta la norma de reparto';
  if (!(num(line.Quantity) > 0)) return 'la cantidad debe ser mayor que cero';
  if (!(num(line.UnitPrice) > 0)) return 'el precio debe ser mayor que cero';
  if ([...invalid].some((k) => k.startsWith(`${line.key}:`))) return 'hay un valor que no se eligió de la lista';
  return null;
}

function cellValue(v: ExcelJS.CellValue): string | number {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('result' in v) return cellValue((v as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue);
    if ('richText' in v) return (v as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join('');
    if ('text' in v) return String((v as ExcelJS.CellHyperlinkValue).text);
    return '';
  }
  return typeof v === 'number' ? v : String(v).trim();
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

interface Props {
  opened: boolean;
  companyId: number | null;
  onClose: () => void;
  onCreated: (docEntry: number) => void;
}

export default function InvoiceWithoutOrderModal({ opened, companyId, onClose, onCreated }: Props) {
  const [supplierCode, setSupplierCode] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [supplierInvalid, setSupplierInvalid] = useState(false);
  const [lines, setLines] = useState<Line[]>(() => [newLine()]);
  const [tried, setTried] = useState(false);
  const [search, setSearch] = useState<{ kind: SearchKind; lineKey: number | null; field: LookupField | null; q: string } | null>(null);
  const [focusKey, setFocusKey] = useState<number | null>(null);
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const routing = useInvoiceAuthorizers(companyId, opened);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [comments, setComments] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!opened) return;
    setSupplierCode('');
    setSupplierName('');
    setSupplierInvalid(false);
    setLines([newLine()]);
    setTried(false);
    setSearch(null);
    setInvalid(new Set());
    setInvoiceNumber('');
    setComments('');
    setFiles([]);
    setStep(0);
    setSubmitError(null);
  }, [opened]);

  const addLine = useCallback(() => {
    const last = lines[lines.length - 1];
    if (last && !last.ItemCode) {
      setFocusKey(last.key);
      return;
    }
    const line = newLine();
    setLines((prev) => [...prev, line]);
    setFocusKey(line.key);
  }, [lines]);

  useEffect(() => {
    if (!opened || step !== 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'a') return;
      if (document.activeElement instanceof HTMLTextAreaElement) return;
      event.preventDefault();
      addLine();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [opened, step, addLine]);

  useEffect(() => {
    if (focusKey == null) return;
    tableRef.current?.querySelector<HTMLInputElement>(`[data-item-cell="${focusKey}"] input`)?.focus();
    setFocusKey(null);
  }, [focusKey, lines]);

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

  const updateLine = (key: number, fields: Partial<Line>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...fields } : l)));

  const removeLine = (key: number) => {
    setLines((prev) => prev.filter((l) => l.key !== key));
    setInvalid((prev) => new Set([...prev].filter((k) => !k.startsWith(`${key}:`))));
  };

  const markInvalid = useCallback((key: number, field: string, value: boolean) => {
    setInvalid((prev) => {
      const id = `${key}:${field}`;
      if (prev.has(id) === value) return prev;
      const next = new Set(prev);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const applyOption = (key: number, field: LookupField, opt: LookupOption) => {
    if (field === 'ItemCode') {
      updateLine(key, { ItemCode: opt.value, ItemDescription: (opt.fill?.ItemDescription ?? '').slice(0, DESCRIPTION_MAX) });
    } else if (field === 'TaxCode') {
      updateLine(key, { TaxCode: opt.value, Rate: num(opt.fill?.Rate) });
    } else {
      updateLine(key, { [field]: opt.value });
    }
    markInvalid(key, field, false);
  };

  const applySupplier = (opt: LookupOption) => {
    setSupplierCode(opt.value);
    setSupplierName(opt.fill?.U_NombreProveedor ?? '');
    setSupplierInvalid(false);
  };

  const fetchRates = async (codes: string[]): Promise<Map<string, number>> => {
    const rates = new Map<string, number>();
    await Promise.all(
      codes.map(async (code) => {
        try {
          const res = await fetch(`${LOOKUP_ENDPOINT}?companyId=${companyId}&kind=tax&q=${encodeURIComponent(code)}`);
          const data = await res.json();
          const match = (data.options as LookupOption[] | undefined)?.find((o) => o.value.toUpperCase() === code.toUpperCase());
          if (match) rates.set(code, num(match.fill?.Rate));
        } catch {
          // Without the rate the total on screen leaves out the VAT; SAP computes the real one.
        }
      })
    );
    return rates;
  };

  const downloadTemplate = async () => {
    const { default: Excel } = await import('exceljs');
    const wb = new Excel.Workbook();
    const ws = wb.addWorksheet('Lineas');
    ws.addRow(TEMPLATE_COLUMNS.map((c) => `${c.label}${c.required ? ' *' : ''}`));
    ws.getRow(1).font = { bold: true };
    ws.columns.forEach((col) => {
      col.width = 20;
    });
    const buf = await wb.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plantilla-lineas-factura.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  };

  const loadExcel = async (file: File | null) => {
    if (!file) return;
    try {
      const { default: Excel } = await import('exceljs');
      const wb = new Excel.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      const ws = wb.worksheets[0];
      if (!ws) throw new Error('El archivo no tiene hojas.');
      const norm = (t: string) => t.replace(/\*/g, '').trim().toLowerCase();
      const byHeader = new Map<string, (typeof TEMPLATE_COLUMNS)[number]['field']>();
      for (const c of TEMPLATE_COLUMNS) {
        byHeader.set(norm(c.label), c.field);
        byHeader.set(norm(c.field), c.field);
      }
      const cols: ((typeof TEMPLATE_COLUMNS)[number]['field'] | null)[] = [];
      ws.getRow(1).eachCell((cell, col) => {
        cols[col] = byHeader.get(norm(String(cell.value ?? ''))) ?? null;
      });
      if (!cols.some(Boolean)) throw new Error('El archivo no tiene los encabezados de la plantilla de líneas.');

      const parsed: Line[] = [];
      for (let r = 2; r <= ws.rowCount; r++) {
        const fields: Partial<Line> = {};
        let has = false;
        ws.getRow(r).eachCell((cell, col) => {
          const field = cols[col];
          const v = cellValue(cell.value);
          if (!field || v === '') return;
          has = true;
          if (field === 'Quantity' || field === 'UnitPrice') {
            fields[field] = Number(String(v).replace(/,/g, '')) || 0;
          } else if (field === 'ItemDescription') {
            fields.ItemDescription = String(v).toUpperCase().slice(0, DESCRIPTION_MAX);
          } else if (field === 'U_Dest_compra') {
            fields.U_Dest_compra = String(v).toUpperCase().slice(0, DESTINATION_MAX);
          } else if (field === 'Currency') {
            fields.Currency = String(v).toUpperCase() === 'USD' ? 'USD' : 'COP';
          } else {
            fields[field] = String(v).trim();
          }
        });
        if (has) parsed.push(newLine(fields));
      }
      if (parsed.length === 0) throw new Error('La plantilla no trae líneas.');

      const codes = [...new Set(parsed.map((l) => l.TaxCode).filter((c) => c.length >= 2))];
      const rates = await fetchRates(codes);
      setLines((prev) => [...prev.filter((l) => !isBlank(l)), ...parsed.map((l) => ({ ...l, Rate: rates.get(l.TaxCode) ?? 0 }))]);
      toast.success(`Se cargaron ${parsed.length} línea(s). Revisa y completa los campos que falten.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo leer el archivo. Usa la plantilla .xlsx.');
    }
  };

  const totals = useMemo(() => {
    let subtotal = 0;
    let tax = 0;
    for (const line of lines) {
      const a = lineAmounts(line);
      subtotal += a.subtotal;
      tax += a.tax;
    }
    return { subtotal, tax, total: subtotal + tax };
  }, [lines]);

  const nonPdf = files.find((f) => !isPdf(f));
  const badLine = lines.map((l, i) => ({ i, problem: lineProblem(l, invalid) })).find((x) => x.problem);

  const missing: string[] = [];
  if (!supplierCode || supplierInvalid) missing.push('elige el proveedor de la lista');
  if (lines.length === 0) missing.push('agrega al menos un artículo');
  if (badLine) missing.push(`línea ${badLine.i + 1}: ${badLine.problem}`);
  if (routing.problem) missing.push(routing.problem);
  if (!invoiceNumber.trim()) missing.push('ingresa el número de la factura');
  if (!comments.trim()) missing.push('escribe un comentario');
  if (files.length === 0) missing.push('adjunta el PDF de la factura');
  if (nonPdf) missing.push(`«${nonPdf.name}» no es un PDF`);
  const ready = missing.length === 0;

  const submit = async () => {
    if (!ready || companyId == null || !routing.authorizer || !routing.department) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const form = new FormData();
      form.set('companyId', String(companyId));
      form.set('cardCode', supplierCode);
      form.set('authorizerId', routing.authorizer.id);
      form.set('departmentId', String(routing.department.id));
      form.set('invoiceNumber', invoiceNumber.trim());
      form.set('comments', comments.trim());
      form.set(
        'lines',
        JSON.stringify(
          lines.map((l) => ({
            ItemCode: l.ItemCode,
            ItemDescription: l.ItemDescription,
            RequiredDate: l.RequiredDate,
            Currency: l.Currency,
            TaxCode: l.TaxCode,
            Quantity: num(l.Quantity),
            UnitPrice: num(l.UnitPrice),
            AccountCode: l.AccountCode,
            CostingCode: l.CostingCode,
            U_Dest_compra: l.U_Dest_compra, // english-check-ignore: SAP field name
          }))
        )
      );
      for (const file of files) form.append('files', file, file.name);

      const res = await fetch('/api/invoices/drafts/without-order', { method: 'POST', body: form });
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

  const totalsPaper = (
    <Paper withBorder radius='md' p='md' maw={420} ml='auto' w='100%'>
      <Stack gap={6}>
        <TotalRow label='Subtotal' value={amount(totals.subtotal)} />
        <TotalRow label='IVA' value={amount(totals.tax)} />
        <TotalRow label='Total' value={amount(totals.total)} strong />
        <Text size='xs' c='dimmed' ta='right'>
          Valores de referencia: SAP calcula los definitivos.
        </Text>
      </Stack>
    </Paper>
  );

  const requiredError = (empty: boolean) => (tried && empty ? 'Obligatorio' : undefined);

  const lookupCell = (line: Line, field: LookupField, kind: SearchKind, label: string, index: number) => (
    <SapLookupInput
      companyId={companyId}
      kind={kind}
      endpoint={LOOKUP_ENDPOINT}
      value={line[field]}
      onChange={(v) => updateLine(line.key, field === 'TaxCode' ? { TaxCode: v, Rate: 0 } : { [field]: v })}
      onSelect={(opt) => applyOption(line.key, field, opt)}
      onExpand={(q) => setSearch({ kind, lineKey: line.key, field, q })}
      onInvalidChange={(v) => markInvalid(line.key, field, v)}
      error={requiredError(!line[field])}
      ariaLabel={`${label} línea ${index + 1}`}
    />
  );

  return (
    <Modal
      opened={opened}
      onClose={submitting ? () => undefined : onClose}
      size='95rem'
      radius='md'
      zIndex={300}
      title={
        <Group gap='sm'>
          <IconFileInvoice size={22} />
          <Title order={3}>Factura sin orden de compra</Title>
        </Group>
      }
    >
      <Stepper active={step} onStepClick={(s) => (s < step ? setStep(s) : undefined)} allowNextStepsSelect={false} size='sm'>
        <Stepper.Step label='Factura' description='Proveedor, artículos y PDF'>
          <Stack gap='md' mt='md'>
            <div>
              <Text fw={700}>1. Selecciona el proveedor</Text>
              <Text size='sm' c='dimmed'>
                Indica el proveedor al que se le va a crear la factura preliminar.
              </Text>
            </div>
            <Group align='flex-end' gap='md'>
              <div style={{ width: 360 }}>
                <SapLookupInput
                  companyId={companyId}
                  kind='vendor'
                  endpoint={LOOKUP_ENDPOINT}
                  size='sm'
                  label='Proveedor'
                  value={supplierCode}
                  onChange={(v) => {
                    setSupplierCode(v);
                    setSupplierName('');
                  }}
                  onSelect={applySupplier}
                  onExpand={(q) => setSearch({ kind: 'vendor', lineKey: null, field: null, q })}
                  onInvalidChange={setSupplierInvalid}
                  error={requiredError(!supplierCode)}
                  ariaLabel='Proveedor'
                />
              </div>
              {supplierName ? (
                <Text fw={600} pb={6}>
                  {supplierName}
                </Text>
              ) : null}
            </Group>

            <Group justify='space-between' align='flex-end' wrap='wrap'>
              <div>
                <Text fw={700}>2. Agrega los artículos</Text>
                <Text size='sm' c='dimmed'>
                  Busca el artículo en cada línea (escribe o usa la lupa). Ctrl + A agrega una línea.
                </Text>
              </div>
              <Group gap='xs'>
                <Button variant='default' size='xs' leftSection={<IconDownload size={14} />} onClick={() => void downloadTemplate()}>
                  Descargar plantilla
                </Button>
                <FileButton onChange={(f) => void loadExcel(f)} accept='.xlsx'>
                  {(props) => (
                    <Button {...props} variant='light' size='xs' leftSection={<IconFileSpreadsheet size={14} />}>
                      Cargar Excel
                    </Button>
                  )}
                </FileButton>
              </Group>
            </Group>

            <div ref={tableRef}>
              <ScrollArea type='auto' offsetScrollbars>
                <Table withTableBorder withColumnBorders verticalSpacing={4} horizontalSpacing={6} style={{ minWidth: 1700 }}>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th style={{ width: 36 }}>#</Table.Th>
                      {LINE_COLUMNS.map((c) => (
                        <Table.Th key={c.label} style={{ minWidth: c.width, whiteSpace: 'nowrap', textAlign: c.right ? 'right' : undefined }}>
                          {c.label}
                          {c.required && (
                            <Text span c='red' fw={700}>
                              {' '}*
                            </Text>
                          )}
                        </Table.Th>
                      ))}
                      <Table.Th style={{ width: 40 }} />
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {lines.map((line, i) => (
                      <Table.Tr key={line.key}>
                        <Table.Td style={{ verticalAlign: 'top' }}>
                          <Text size='xs' fw={600}>
                            {i + 1}
                          </Text>
                        </Table.Td>
                        <Table.Td style={{ verticalAlign: 'top' }} data-item-cell={line.key}>
                          {lookupCell(line, 'ItemCode', 'item', 'Artículo', i)}
                        </Table.Td>
                        <Table.Td style={{ verticalAlign: 'top' }}>
                          <TextInput
                            size='xs'
                            maxLength={DESCRIPTION_MAX}
                            value={line.ItemDescription}
                            onChange={(e) => updateLine(line.key, { ItemDescription: e.currentTarget.value.toUpperCase() })}
                            error={requiredError(!line.ItemDescription.trim())}
                            aria-label={`Descripción línea ${i + 1}`}
                          />
                        </Table.Td>
                        <Table.Td style={{ verticalAlign: 'top' }}>
                          <NumberInput
                            size='xs'
                            value={line.Quantity}
                            onChange={(v) => updateLine(line.key, { Quantity: v === '' ? '' : Number(v) })}
                            min={0}
                            thousandSeparator='.'
                            decimalSeparator=','
                            allowNegative={false}
                            error={
                              line.Quantity !== '' && !(num(line.Quantity) > 0) ? 'Mayor que cero' : requiredError(line.Quantity === '')
                            }
                            aria-label={`Cantidad línea ${i + 1}`}
                          />
                        </Table.Td>
                        <Table.Td style={{ verticalAlign: 'top' }}>
                          <NumberInput
                            size='xs'
                            value={line.UnitPrice}
                            onChange={(v) => updateLine(line.key, { UnitPrice: v === '' ? '' : Number(v) })}
                            min={0}
                            thousandSeparator='.'
                            decimalSeparator=','
                            allowNegative={false}
                            error={
                              line.UnitPrice !== '' && !(num(line.UnitPrice) > 0) ? 'Mayor que cero' : requiredError(line.UnitPrice === '')
                            }
                            aria-label={`Precio línea ${i + 1}`}
                          />
                        </Table.Td>
                        <Table.Td style={{ verticalAlign: 'top' }}>
                          <NativeSelect
                            size='xs'
                            data={['COP', 'USD']}
                            value={line.Currency}
                            onChange={(e) => updateLine(line.key, { Currency: e.currentTarget.value })}
                            aria-label={`Moneda línea ${i + 1}`}
                          />
                        </Table.Td>
                        <Table.Td style={{ verticalAlign: 'top' }}>{lookupCell(line, 'TaxCode', 'tax', 'IVA', i)}</Table.Td>
                        <Table.Td style={{ verticalAlign: 'top' }}>{lookupCell(line, 'AccountCode', 'account', 'Cuenta', i)}</Table.Td>
                        <Table.Td style={{ verticalAlign: 'top' }}>{lookupCell(line, 'CostingCode', 'costing', 'Norma reparto', i)}</Table.Td>
                        <Table.Td style={{ verticalAlign: 'top' }}>
                          <TextInput
                            size='xs'
                            type='date'
                            value={line.RequiredDate}
                            onChange={(e) => updateLine(line.key, { RequiredDate: e.currentTarget.value || todayBogota() })}
                            aria-label={`Fecha requerida línea ${i + 1}`}
                          />
                        </Table.Td>
                        <Table.Td style={{ verticalAlign: 'top' }}>
                          <TextInput
                            size='xs'
                            maxLength={DESTINATION_MAX}
                            value={line.U_Dest_compra}
                            onChange={(e) => updateLine(line.key, { U_Dest_compra: e.currentTarget.value.toUpperCase() }) /* english-check-ignore: SAP field name */}
                            aria-label={`Destino línea ${i + 1}`}
                          />
                        </Table.Td>
                        <Table.Td style={{ verticalAlign: 'top', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <Text size='sm' pt={4}>
                            {amount(lineAmounts(line).total)}
                          </Text>
                        </Table.Td>
                        <Table.Td style={{ verticalAlign: 'top' }}>
                          <ActionIcon
                            variant='subtle'
                            color='red'
                            disabled={lines.length === 1}
                            onClick={() => removeLine(line.key)}
                            aria-label={`Quitar línea ${i + 1}`}
                          >
                            <IconTrash size={16} />
                          </ActionIcon>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
              <Button mt='sm' variant='light' leftSection={<IconPlus size={16} />} onClick={addLine}>
                Agregar línea
              </Button>
            </div>

            {totalsPaper}

            <div>
              <Text fw={700}>3. Autorizador, número de factura y comentarios</Text>
            </div>
            <Grid>
              <Grid.Col span={{ base: 12, md: 5 }}>
                <InvoiceAuthorizerField state={routing} />
              </Grid.Col>
              <Grid.Col span={{ base: 12, md: 3 }}>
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
              <Grid.Col span={{ base: 12, md: 4 }}>
                <Textarea
                  label='Comentarios'
                  placeholder='Escribe aquí tu comentario para el aprobador'
                  value={comments}
                  onChange={(e) => setComments(e.currentTarget.value.toUpperCase())}
                  maxLength={COMMENTS_MAX}
                  autosize
                  minRows={2}
                  description={`${comments.length}/${COMMENTS_MAX}`}
                  required
                />
              </Grid.Col>
            </Grid>

            <div>
              <Text fw={700}>4. Sube la factura</Text>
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
              <Text size='sm' c={tried ? 'red' : 'dimmed'} style={{ flex: 1 }}>
                {ready ? '' : `Para continuar: ${missing.join(', ')}.`}
              </Text>
              <Group gap='xs'>
                <Button variant='default' radius='xl' onClick={onClose}>
                  Cancelar
                </Button>
                <Button
                  radius='xl'
                  onClick={() => {
                    setTried(true);
                    if (ready) setStep(1);
                  }}
                >
                  Crear factura preliminar
                </Button>
              </Group>
            </Group>
          </Stack>
        </Stepper.Step>

        <Stepper.Step label='Confirmación' description='Revisa y envía a aprobar'>
          <Stack gap='md' mt='md'>
            <Title order={4}>
              Confirmar factura preliminar {invoiceNumber.trim()} · {supplierName || supplierCode}
            </Title>
            <Grid>
              <Grid.Col span={{ base: 12, md: 7 }}>
                <Stack gap='md'>
                  <Text fw={700}>1. Confirma las líneas de la factura</Text>
                  <ScrollArea type='auto'>
                    <Table striped withTableBorder verticalSpacing='xs' miw={600}>
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th w={60}>Línea</Table.Th>
                          <Table.Th w={110}>Artículo</Table.Th>
                          <Table.Th>Descripción</Table.Th>
                          <Table.Th ta='right'>Cantidad</Table.Th>
                          <Table.Th ta='right'>IVA</Table.Th>
                          <Table.Th ta='right'>Total línea</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {lines.map((line, i) => {
                          const a = lineAmounts(line);
                          return (
                            <Table.Tr key={line.key}>
                              <Table.Td>{i + 1}</Table.Td>
                              <Table.Td>{line.ItemCode}</Table.Td>
                              <Table.Td>
                                <Text size='sm' lineClamp={2}>
                                  {line.ItemDescription}
                                </Text>
                              </Table.Td>
                              <Table.Td ta='right'>{amount(line.Quantity, 2)}</Table.Td>
                              <Table.Td ta='right'>{amount(a.tax)}</Table.Td>
                              <Table.Td ta='right' style={{ whiteSpace: 'nowrap' }}>
                                {line.Currency} {amount(a.total)}
                              </Table.Td>
                            </Table.Tr>
                          );
                        })}
                      </Table.Tbody>
                    </Table>
                  </ScrollArea>
                  {totalsPaper}

                  <Text fw={700}>2. Confirma quién autoriza</Text>
                  <Text size='sm' c='dimmed'>
                    Elegiste a {routing.authorizer?.name ?? '—'}. La factura la podrán autorizar todos los autorizadores de este
                    departamento en el módulo de Autorizaciones, no solo la persona elegida.
                  </Text>
                  <InvoiceRecipients departmentName={routing.department?.name ?? null} recipients={routing.recipients} />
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
              <Button variant='default' radius='xl' leftSection={<IconArrowLeft size={16} />} onClick={() => setStep(0)} disabled={submitting}>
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

      {search && companyId != null && (
        <PurchaseSearchModal
          opened
          onClose={() => setSearch(null)}
          companyId={companyId}
          kind={search.kind}
          initialQuery={search.q}
          endpoint={SEARCH_ENDPOINT}
          onSelect={(opt) =>
            search.lineKey == null || search.field == null ? applySupplier(opt) : applyOption(search.lineKey, search.field, opt)
          }
        />
      )}
    </Modal>
  );
}
