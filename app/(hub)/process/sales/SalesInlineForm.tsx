'use client';

import React, { useEffect, useRef, useState } from 'react';
import type ExcelJS from 'exceljs';
import { ActionIcon, Alert, Badge, Button, FileButton, Group, Loader, NumberInput, Pagination, ScrollArea, SegmentedControl, Select, Stack, Table, Text, TextInput, Textarea } from '@mantine/core';
import { IconDownload, IconFileSpreadsheet, IconPaperclip, IconPlus, IconSend, IconTrash, IconX } from '@tabler/icons-react';
import { LINE_HEADERS, MAX_IMPORT_LINES, rowsToLines } from '../../../../lib/sales/linesImport';
import toast from 'react-hot-toast';
import SapLookupInput from '../purchases/SapLookupInput';
import SalesSearchModal, { type SearchKind } from './SalesSearchModal';
import SalesPdfImport, { type PdfOffer } from './SalesPdfImport';
import { TransportBadge, TransportSummary, useItemTransport } from './TransportBadge';
import { sapErrorText } from '../../../../lib/purchases/sapErrorHint';
import { sapSafeFilename, validateAttachments } from '../../../../lib/purchases/attachments';
import { SALES_ATTACHMENT_ACCEPT, SALES_ATTACHMENT_RULES, type AttachmentFile } from '../../../../lib/sales/attachments';
import {
  buildServiceCode, MSG_CLIENT_WITHOUT_CODE, MSG_CLIENT_WITHOUT_SITES, MSG_SITE_WITHOUT_CODE, offerFormLayout, parseTypeRule, pickDiscount, serviceParts, serviceType, stripServiceCode,
  type DiscountRule, type ServiceSite,
} from '../../../../lib/sales/serviceCoding';

/**
 * Oferta de venta DENTRO de «Crear Nueva Solicitud» (Mis solicitudes), debajo del
 * proceso, igual que la solicitud de compra. Al enviar, el servidor crea la oferta en
 * SAP (cotización + borrador, como SAPSEND), abre la solicitud con el flujo «Oferta de
 * venta» y el flujo decide: pedido directo o autorizaciones (precio / cupo).
 */

interface Props {
  companyId: string;
  /** Ya no se usa: el asunto se arma solo (se conserva por compatibilidad). */
  subject?: string;
  onDone: (result: { ok: boolean; message: string }) => void;
  /** Editar una oferta guardada en borrador (DocEntry del borrador): misma ventana, ya llena. */
  editDocEntry?: number;
  /** Opción con la que arranca el formulario (el proceso «Pedido directo de venta» llega con 'directo'). */
  initialModo?: 'enviar' | 'borrador' | 'directo';
}

interface Line {
  ItemCode?: string;
  ItemDescription?: string;
  Quantity?: number | string;
  UnitPrice?: number | string;
  ListPrice?: number | null;
  WarehouseCode?: string;
  TaxCode?: string;
  /** Line discount in percent; only shown when the company allows it (Meditrack). */
  DiscountPercent?: number | string | null;
  /** Línea de la cotización a la que está enlazada (solo al editar un borrador). */
  BaseLine?: number | null;
  /** Nota de la IA al montar la oferta desde el PDF (p. ej. «Revisar: emparejado por descripción»). */
  aiNote?: string | null;
}

type Readiness = 'loading' | 'ready' | 'no-write' | 'no-sap';
/** Qué hace el botón al crear: enviar al flujo, guardar en borrador o pedido directo (si la empresa lo tiene). */
type Modo = 'enviar' | 'borrador' | 'directo';
type CompanyOptions = { pedidoDirecto: boolean; descripcionEditable: boolean; exigeOc: boolean; allowLineDiscount?: boolean; serviceCoding?: boolean };
/** Service codes of the chosen customer (companies with service_coding_enabled only). */
type CodingData = {
  clientCode: string | null; sites: ServiceSite[]; duplicates: string[]; invalid: { shipToCode: string; value: string }[];
  discounts: DiscountRule[]; typeRule: string; today: string;
};

/** Valor de celda de ExcelJS -> valor plano. */
function cellValue(v: ExcelJS.CellValue): unknown {
  if (v == null) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if ('result' in v) return (v as ExcelJS.CellFormulaValue).result ?? null;
    if ('richText' in v) return (v as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join('');
    if ('text' in v) return (v as ExcelJS.CellHyperlinkValue).text;
    return null;
  }
  return v;
}

const notifySapError = (msg: string) => toast.error(sapErrorText(msg), { duration: 12000, style: { whiteSpace: 'pre-line', maxWidth: 520 } });
const empty = (v: unknown) => v == null || String(v).trim() === '';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());

export default function SalesInlineForm({ companyId, onDone, editDocEntry, initialModo }: Props) {
  const editing = Boolean(editDocEntry);
  const [loadingDraft, setLoadingDraft] = useState(editing);
  const [readiness, setReadiness] = useState<Readiness>('loading');
  const [cardCode, setCardCode] = useState('');
  const [cardName, setCardName] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [numAtCard, setNumAtCard] = useState('');
  const [comments, setComments] = useState('');
  const [pickRemark, setPickRemark] = useState('');
  /** Internal comment for the warehouse (SAP U_SEND_InterComments); Comments is the one for the customer. */
  const [interComments, setInterComments] = useState('');
  /** Annexes to upload with the offer (customer PO, supporting files) and the ones already in SAP (editing). */
  const [annexes, setAnnexes] = useState<File[]>([]);
  const [savedAnnexes, setSavedAnnexes] = useState<AttachmentFile[]>([]);
  const [opts, setOpts] = useState<CompanyOptions>({ pedidoDirecto: false, descripcionEditable: false, exigeOc: true, allowLineDiscount: false });
  const [importing, setImporting] = useState(false);
  /** Página de líneas visible: con cientos de líneas (OC grandes) dibujar todas cuelga el navegador. */
  const [linePage, setLinePage] = useState(1);
  /** Bodega elegida para asignar masivamente. */
  const [bulkWh, setBulkWh] = useState('');
  const [companyName, setCompanyName] = useState('');
  /** Avisos de la oferta montada desde el PDF (lo que no se pudo y lo que hay que revisar). */
  const [pdfAvisos, setPdfAvisos] = useState<string[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** Puntos de entrega (direcciones de envío del cliente), como ModalLogistic de SAPSEND. */
  const [addresses, setAddresses] = useState<{ AddressName: string; Street: string; Block: string; City: string; County: string; Country: string; isDefault: boolean }[]>([]);
  const [shipTo, setShipTo] = useState('');
  /** Service codes of the customer (Meditrack); null while not loaded or when the company does not use them. */
  const [coding, setCoding] = useState<CodingData | null>(null);
  const [codingError, setCodingError] = useState('');
  const [payTo, setPayTo] = useState('');
  const [lines, setLines] = useState<Line[]>([{}]);
  const [saving, setSaving] = useState(false);
  /** Al crear: enviar a autorización, guardar en borrador (como SAPSEND) o pedido directo (si la empresa lo permite). */
  const [modo, setModo] = useState<Modo>(initialModo ?? 'enviar');
  const enviar = modo !== 'borrador';
  /** Búsqueda ampliada abierta («*» + Enter o lupa): tipo, línea y texto. */
  const [search, setSearch] = useState<{ kind: SearchKind; line?: number; q?: string; itemCode?: string; cardCode?: string } | null>(null);
  const [tried, setTried] = useState(false);
  const [errors, setErrors] = useState<{ field: string; error: string }[]>([]);

  useEffect(() => {
    let cancelled = false;
    setReadiness('loading');
    fetch('/api/sales/access')
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        const c = (d.companies ?? []).find((x: { idCompany: number }) => String(x.idCompany) === companyId);
        if (c?.options) setOpts(c.options);
        if (c?.companyName) setCompanyName(String(c.companyName).trim());
        if (!c?.canWrite) setReadiness('no-write');
        else if (!c.ready) setReadiness('no-sap');
        else setReadiness('ready');
      })
      .catch(() => !cancelled && setReadiness('no-write'));
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  const errorFor = (field: string) => errors.find((e) => e.field === field)?.error;
  /** Meditrack pieces (site, 10-digit code, automatic discount) only for companies with service codes. */
  const layout = offerFormLayout(opts);
  const setLine = (i: number, patch: Partial<Line>) => setLines((prev) => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  /** Precio de lista del cliente para el artículo elegido: se propone como precio de venta. */
  const loadPrice = async (i: number, itemCode: string) => {
    if (!cardCode || !itemCode) return;
    try {
      const r = await fetch(`/api/sales/price?companyId=${companyId}&cardCode=${encodeURIComponent(cardCode)}&itemCode=${encodeURIComponent(itemCode)}`);
      const d = await r.json();
      if (r.ok) setLines((prev) => prev.map((l, j) => (j === i ? { ...l, ListPrice: d.price ?? null, UnitPrice: l.UnitPrice ?? d.price ?? '' } : l)));
    } catch {
      /* el precio se puede digitar */
    }
  };

  /** Al elegir el cliente: sus puntos de entrega y la dirección de facturación por defecto. */
  const loadCustomer = async (code: string, preferShipTo?: string) => {
    setAddresses([]);
    setShipTo('');
    setPayTo('');
    setCoding(null);
    setCodingError('');
    if (!code) return;
    // Companies with service codes: the site list (coded ship-to addresses) replaces the delivery point list.
    if (layout.showSiteSelect) {
      fetch(`/api/sales/service-coding?companyId=${companyId}&cardCode=${encodeURIComponent(code)}`, { cache: 'no-store' })
        .then(async (r) => {
          const d = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(d.error || 'No se pudieron leer las sedes del cliente');
          if (!d.enabled) return;
          setCoding(d as CodingData);
          const sites = (d.sites ?? []) as ServiceSite[];
          if (preferShipTo && sites.some((x) => x.shipToCode === preferShipTo)) setShipTo(preferShipTo);
          else if (sites.length === 1) setShipTo(sites[0].shipToCode);
          else setShipTo('');
        })
        .catch((e) => setCodingError((e as Error).message));
    }
    try {
      const r = await fetch(`/api/sales/search?companyId=${companyId}&kind=customer_detail&cardCode=${encodeURIComponent(code)}`);
      const d = await r.json();
      if (!r.ok) return;
      const rows = (d.rows ?? []) as typeof addresses & { BilltoDefault?: string }[];
      setAddresses(rows);
      const def = rows.find((a) => a.isDefault) ?? (rows.length === 1 ? rows[0] : undefined);
      if (layout.showSiteSelect) {
        /* the site is chosen from the coded sites (above) */
      } else if (preferShipTo && rows.some((a) => a.AddressName === preferShipTo)) setShipTo(preferShipTo);
      else if (def) setShipTo(def.AddressName);
      setPayTo(String((rows[0] as { BilltoDefault?: string } | undefined)?.BilltoDefault ?? ''));
    } catch {
      /* el usuario puede seguir; SAP usa la dirección por defecto */
    }
  };
  // Editar: cargar el borrador guardado.
  useEffect(() => {
    if (!editDocEntry || readiness !== 'ready') return;
    let cancelled = false;
    setLoadingDraft(true);
    fetch(`/api/sales/drafts?companyId=${companyId}&docEntry=${editDocEntry}`, { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (!r.ok) throw new Error(d.error || 'No se pudo abrir el borrador');
        const x = d.draft;
        setCardCode(String(x.cardCode ?? ''));
        setCardName(String(x.cardName ?? ''));
        setDueDate(String(x.dueDate ?? ''));
        setNumAtCard(String(x.numAtCard ?? ''));
        setPickRemark(String(x.pickRemark ?? ''));
        setComments(String(x.comments ?? ''));
        setInterComments(String(x.interComments ?? ''));
        fetch(`/api/sales/attachments?companyId=${companyId}&docEntry=${editDocEntry}`, { cache: 'no-store' })
          .then((a) => (a.ok ? a.json() : null))
          .then((a) => !cancelled && a && setSavedAnnexes(a.files ?? []))
          .catch(() => undefined);
        setLines((x.lines ?? []).length ? x.lines : [{}]);
        loadCustomer(String(x.cardCode ?? ''), String(x.shipTo ?? '')).then(() => x.payTo && setPayTo(String(x.payTo)));
      })
      .catch((e) => toast.error((e as Error).message))
      .finally(() => !cancelled && setLoadingDraft(false));
    return () => {
      cancelled = true;
    };
  }, [editDocEntry, readiness, companyId]);

  const selectedAddress = addresses.find((a) => a.AddressName === shipTo);
  /** Asunto automático: «OV - NOMBRE DEL CLIENTE - NIT - OC del cliente» (sin OC, la primera línea). */
  const autoSubject = ['OV', cardName, cardCode, numAtCard.trim() ? `OC ${numAtCard.trim()}` : lines[0]?.ItemDescription ?? lines[0]?.ItemCode ?? ''].map((x) => String(x ?? '').trim()).filter(Boolean).join(' - ');

  /** Plantilla de líneas para el cargue desde Excel. */
  const downloadTemplate = async () => {
    const { default: ExcelJS } = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Lineas');
    ws.addRow([...LINE_HEADERS]);
    ws.addRow(['10223', 10, '', '', '']);
    ws.getRow(1).font = { bold: true };
    ws.columns.forEach((col) => {
      col.width = 22;
    });
    const buf = await wb.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plantilla-lineas-oferta-venta.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  };

  /** Lee el Excel, valida las líneas contra SAP y las agrega a la oferta (precio de lista siempre de SAP). */
  const importExcel = async (file: File | null) => {
    if (!file) return;
    if (!cardCode) {
      toast.error('Elija primero el cliente: el precio de lista depende de él.');
      return;
    }
    setImporting(true);
    try {
      const { default: ExcelJS } = await import('exceljs');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      const ws = wb.worksheets[0];
      if (!ws) throw new Error('El archivo no tiene hojas.');
      const heads: string[] = [];
      ws.getRow(1).eachCell((cell, col) => {
        heads[col] = String(cellValue(cell.value) ?? '').trim();
      });
      const raw: { row: number; values: Record<string, unknown> }[] = [];
      for (let r = 2; r <= ws.rowCount && raw.length < MAX_IMPORT_LINES; r++) {
        const values: Record<string, unknown> = {};
        ws.getRow(r).eachCell((cell, col) => {
          if (heads[col]) values[heads[col]] = cellValue(cell.value);
        });
        raw.push({ row: r, values });
      }
      const parsed = rowsToLines(raw);
      if (!parsed.lines.length) throw new Error(parsed.errors[0]?.error ?? 'El archivo no tiene líneas. Use la plantilla.');
      const res = await fetch('/api/sales/lines-validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId: Number(companyId), cardCode, lines: parsed.lines }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'No se pudieron validar las líneas en SAP');
      const errs = [...parsed.errors, ...(d.errors ?? [])] as { row: number; error: string }[];
      const ok = (d.lines ?? []) as Line[];
      if (ok.length) setLines((prev) => [...prev.filter((l) => !empty(l.ItemCode)), ...ok]);
      if (errs.length) {
        toast.error(`${ok.length} línea(s) cargada(s); ${errs.length} con error:\n${errs.slice(0, 8).map((e) => `Fila ${e.row}: ${e.error}`).join('\n')}${errs.length > 8 ? '\n…' : ''}`, { duration: 15000, style: { whiteSpace: 'pre-line', maxWidth: 560 } });
      } else toast.success(`${ok.length} línea(s) cargada(s) desde Excel.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const transport = useItemTransport(companyId, lines.map((l) => l.ItemCode));
  const selectedSite = coding?.sites.find((x) => x.shipToCode === shipTo) ?? null;
  const typeRule = parseTypeRule(coding?.typeRule);
  /** Automatic discount of a line (service codes): from the approved table by client and category. */
  const autoDiscount = (l: Line) => {
    const parts = serviceParts(l.ItemCode);
    if (!coding?.clientCode || !parts) return 0;
    return pickDiscount(coding.discounts, coding.clientCode, parts.category, coding.today);
  };
  /** 10-digit code of a line, or the reason why it cannot be built. */
  const lineCode = (l: Line): { code: string | null; problem: string | null } => {
    if (empty(l.ItemCode)) return { code: null, problem: null };
    const parts = serviceParts(l.ItemCode);
    if (!parts) return { code: null, problem: 'No es un servicio codificado (5 dígitos)' };
    const type = serviceType(parts.category, typeRule);
    if (!type) return { code: null, problem: `Categoría ${parts.category} sin tipo de servicio` };
    if (!coding?.clientCode) return { code: null, problem: 'Cliente sin código de servicio' };
    if (!selectedSite) return { code: null, problem: 'Elija la sede' };
    return { code: buildServiceCode({ type, clientCode: coding.clientCode, siteCode: selectedSite.siteCode, itemCode: String(l.ItemCode).trim() }), problem: null };
  };
  const lineDiscount = (l: Line) =>
    layout.discountMode === 'automatic' ? autoDiscount(l) : layout.discountMode === 'manual' ? Math.min(100, Math.max(0, Number(l.DiscountPercent || 0))) : 0;
  const lineTotal = (l: Line) => Number(l.Quantity || 0) * Number(l.UnitPrice || 0) * (1 - lineDiscount(l) / 100);
  const total = lines.reduce((a, l) => a + lineTotal(l), 0);
  const LINES_PER_PAGE = 50;
  const linePages = Math.max(1, Math.ceil(lines.length / LINES_PER_PAGE));
  const curPage = Math.min(linePage, linePages);
  const pageStart = (curPage - 1) * LINES_PER_PAGE;
  const money = (v: number) => `$ ${Math.round(v * 100) / 100 === Math.round(v) ? Math.round(v).toLocaleString('es-CO') : v.toLocaleString('es-CO', { maximumFractionDigits: 2 })}`;
  /** Líneas con artículo y sin bodega (llegan así del PDF o del Excel cuando el artículo no tiene bodega por defecto). */
  const missingWarehouseCount = lines.filter((l) => !empty(l.ItemCode) && empty(l.WarehouseCode)).length;
  /** Asignar una bodega a varias líneas de una vez (Nicolás Rivera, 2026-11-24). */
  const assignWarehouse = (wh: string, onlyEmpty: boolean) => {
    if (!wh.trim()) {
      toast.error('Elija primero la bodega.');
      return;
    }
    const aplica = (l: Line) => !empty(l.ItemCode) && !(onlyEmpty && !empty(l.WarehouseCode));
    const n = lines.filter(aplica).length;
    setLines((prev) => prev.map((l) => (aplica(l) ? { ...l, WarehouseCode: wh.trim() } : l)));
    toast.success(`Bodega ${wh.trim()} asignada a ${n} línea(s).`);
  };

  const submit = async () => {
    setTried(true);
    setErrors([]);
    const missing: string[] = [];
    if (!cardCode) missing.push('Cliente');
    if (!dueDate) missing.push('Fecha de entrega');
    if (opts.exigeOc && !numAtCard.trim()) missing.push('Orden de compra del cliente');
    if (layout.showSiteSelect) {
      if (!coding) {
        toast.error(codingError || 'Espere a que carguen las sedes del cliente.');
        return;
      }
      const block = !coding.clientCode ? MSG_CLIENT_WITHOUT_CODE
        : !coding.sites.length ? MSG_CLIENT_WITHOUT_SITES
          : coding.duplicates.length ? `El cliente tiene sedes con el mismo código en SAP (${coding.duplicates.join(', ')}).` : null;
      if (block) {
        toast.error(block, { duration: 10000 });
        return;
      }
      if (!selectedSite) missing.push('Sede');
      const bad = lines.map((l, i) => ({ i, p: lineCode(l).problem })).filter((x) => x.p && x.p !== 'Elija la sede');
      if (bad.length) {
        toast.error(`Líneas sin código de servicio: ${bad.map((x) => `línea ${x.i + 1} (${x.p})`).join(' · ')}.`, { duration: 10000 });
        return;
      }
    } else if (addresses.length > 0 && !shipTo) missing.push('Punto de entrega');
    lines.forEach((l, i) => {
      if (empty(l.ItemCode)) missing.push(`Línea ${i + 1} · Artículo`);
      if (!(Number(l.Quantity) > 0)) missing.push(`Línea ${i + 1} · Cantidad`);
      if (empty(l.UnitPrice)) missing.push(`Línea ${i + 1} · Precio`);
      if (empty(l.WarehouseCode)) missing.push(`Línea ${i + 1} · Bodega`);
    });
    if (missing.length) {
      toast.error(`Complete los campos obligatorios: ${missing.join(' · ')}.`);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...(editing ? { accion: 'actualizar', docEntry: editDocEntry } : {}),
        companyId: Number(companyId),
        subject: autoSubject,
        header: {
          CardCode: cardCode, DocDueDate: dueDate, NumAtCard: numAtCard, Comments: comments.trim() || undefined, U_SEND_InterComments: interComments.trim() || undefined,
          PickRemark: pickRemark || undefined, ShipToCode: shipTo || undefined, PayToCode: payTo || undefined,
        },
        lines,
        modo,
        enviar,
      };
      // New offer with annexes: one multipart request, so SAP gets the annexes before the offer (and a direct order).
      let body: BodyInit = JSON.stringify(payload);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (!editing && annexes.length) {
        const form = new FormData();
        form.append('payload', JSON.stringify(payload));
        annexes.forEach((f) => form.append('files', f, f.name));
        body = form;
        delete headers['Content-Type'];
      }
      const res = await fetch(editing ? '/api/sales/drafts' : '/api/sales/offers', { method: 'POST', headers, body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notifySapError(String(data.error || 'No se pudo crear la oferta de venta'));
        setErrors(Array.isArray(data.errors) ? data.errors : []);
        return;
      }
      if (editing) {
        let note = '';
        if (annexes.length) {
          const form = new FormData();
          form.append('companyId', companyId);
          form.append('docEntry', String(editDocEntry));
          annexes.forEach((f) => form.append('files', f, f.name));
          const up = await fetch('/api/sales/attachments', { method: 'POST', body: form });
          const ud = await up.json().catch(() => ({}));
          note = up.ok ? ` ${annexes.length} anexo(s) agregado(s).` : ` Los anexos no se agregaron: ${ud.error || 'error de SAP'}.`;
        }
        onDone({ ok: true, message: `Borrador #${editDocEntry} actualizado en SAP (cotización y borrador).${note}` });
        return;
      }
      onDone({
        ok: true,
        message: data.saved
          ? `Oferta de venta #${data.docEntry} guardada en borrador: solicitud #${data.idRequest ?? '—'}. Ábrala en Mis solicitudes para editarla o enviarla a pedido.`
          : modo === 'directo'
            ? `Oferta #${data.docEntry} enviada a pedido directo: solicitud #${data.idRequest}. El pedido se crea en SAP sin autorizaciones.`
            : `Oferta de venta #${data.docEntry} creada. El flujo revisa precio y cupo y la envía a autorización si hace falta.`,
      });
    } catch {
      toast.error('Error de red al crear la oferta de venta');
    } finally {
      setSaving(false);
    }
  };

  if (readiness === 'loading' || (readiness === 'ready' && loadingDraft)) return <Loader size="sm" />;
  if (readiness === 'no-write') {
    return (
      <Alert color="yellow" title="Oferta de venta">
        No tiene permiso para crear ofertas de venta en esta empresa (Ventas · Gestionar ofertas).
      </Alert>
    );
  }
  if (readiness === 'no-sap') {
    return (
      <Alert color="yellow" title="Oferta de venta">
        Esta empresa no tiene conexión a SAP configurada; no se pueden crear ofertas de venta.
      </Alert>
    );
  }

  /** Adds annexes (validated like the server: type, size, count); names are cleaned when they go to SAP. */
  const addAnnexes = (files: File[]) => {
    setAnnexes((prev) => {
      const fresh = files.filter((f) => !prev.some((p) => p.name === f.name && p.size === f.size));
      const all = [...prev, ...fresh];
      const check = validateAttachments(all.map((f) => ({ name: f.name, size: f.size })), SALES_ATTACHMENT_RULES);
      if (check.error) { toast.error(check.error); return prev; }
      if (check.rejected.length) { toast.error(check.rejected.map((r) => r.error).join(' ')); return [...prev, ...fresh.filter((f) => !check.rejected.some((r) => r.name === f.name))]; }
      return all;
    });
  };

  /** Oferta montada desde el PDF con la IA del navegador: llena cliente, punto de entrega, OC, fecha y líneas. */
  const loadFromPdf = (r: PdfOffer) => {
    if (!editing) {
      setCardCode(r.customer.CardCode);
      setCardName(r.customer.CardName);
      loadCustomer(r.customer.CardCode);
    }
    // Se suman a las filas que ya tenga la oferta (las vacías se descartan).
    setLines((prev) => [...prev.filter((l) => !empty(l.ItemCode)), ...(r.lines as Line[])]);
    setLinePage(1);
    if (r.numeroOrdenCompra) setNumAtCard(r.numeroOrdenCompra);
    // The customer PO read by the AI goes as an annex of the offer.
    if (r.file) addAnnexes([r.file]);
    if (r.fechaEntrega && r.fechaEntrega >= today()) setDueDate(r.fechaEntrega);
    const revisar = (r.lines as Line[]).filter((l) => String(l.aiNote ?? '').startsWith('Revisar')).length;
    setPdfAvisos([
      `Oferta montada desde el PDF: ${r.customer.CardName} · ${r.lines.length} línea(s)${r.leidas && r.leidas !== r.lines.length ? ` de ${r.leidas} leídas en el PDF` : ''}${r.numeroOrdenCompra ? ` · OC ${r.numeroOrdenCompra}` : ''}.`,
      ...(revisar ? [`${revisar} línea(s) marcadas Revisar: la IA eligió el artículo por la descripción y hay otros parecidos.`] : []),
      ...(!r.fechaEntrega || r.fechaEntrega < today() ? ['El PDF no trae una fecha de entrega válida: indíquela.'] : []),
      ...r.warnings,
    ]);
    toast.success(`${r.lines.length} línea(s) agregada(s) desde el PDF. Revise la oferta y créela.`);
  };

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="wrap" gap="xs">
        <Text size="sm" c="dimmed">¿Tiene la orden de compra del cliente en PDF? La IA (de su navegador o su agente) la lee y monta la oferta.</Text>
        <SalesPdfImport companyId={companyId} companyName={companyName} cardCode={editing ? cardCode : undefined} onLoaded={loadFromPdf} />
      </Group>
      {pdfAvisos && (
        <Alert color="violet" variant="light" withCloseButton onClose={() => setPdfAvisos(null)} title="Revise antes de crear">
          {pdfAvisos.map((a, i) => <Text key={i} size="sm">{a}</Text>)}
        </Alert>
      )}
      <Group grow align="flex-start">
        {editing ? (
          <TextInput label="Cliente" value={`${cardCode} · ${cardName}`} readOnly description="En un borrador no se cambia el cliente (como en SAPSEND)." />
        ) : (
        <SapLookupInput
          label={<>Cliente <Text span c="red">*</Text></>}
          companyId={companyId}
          endpoint="/api/sales/lookup"
          kind="customer"
          value={cardCode}
          onChange={(v) => {
            setCardCode(v);
            setCardName('');
            setAddresses([]);
            setShipTo('');
          }}
          onSelect={(o) => {
            setCardCode(o.value);
            setCardName(o.fill?.CardName ?? '');
            loadCustomer(o.value);
          }}
          error={errorFor('CardCode') ?? (tried && !cardCode ? 'Obligatorio' : undefined)}
          ariaLabel="Cliente"
          onExpand={(q) => setSearch({ kind: 'customer', q })}
        />
        )}
        <TextInput
          label={<>Fecha de entrega <Text span c="red">*</Text></>}
          type="date"
          min={today()}
          value={dueDate}
          onChange={(e) => setDueDate(e.currentTarget.value)}
          error={errorFor('DocDueDate') ?? (tried && !dueDate ? 'Obligatorio' : undefined)}
        />
        <TextInput label={<>Orden de compra del cliente {opts.exigeOc && <Text span c="red">*</Text>}</>} description="Referencia del cliente: va en el asunto." value={numAtCard} maxLength={100}
          onChange={(e) => setNumAtCard(e.currentTarget.value)} error={errorFor('NumAtCard') ?? (tried && opts.exigeOc && !numAtCard.trim() ? 'Obligatorio' : undefined)} />
      </Group>
      {cardName && (
        <Group gap="xs">
          <Text size="sm" c="dimmed">
            {cardName}
          </Text>
          <Button size="compact-xs" variant="subtle" onClick={() => setSearch({ kind: 'recent_orders', cardCode })}>
            Pedidos recientes
          </Button>
        </Group>
      )}
      {cardCode && cardName && layout.showSiteSelect && (
        <Stack gap="xs">
          {codingError && <Alert color="red" variant="light" p="xs">{codingError}</Alert>}
          {!coding && !codingError && <Group gap="xs"><Loader size="xs" /><Text size="xs" c="dimmed">{'Cargando las sedes del cliente…'}</Text></Group>}
          {coding && !coding.clientCode && (
            <Alert color="red" variant="light" title="Cliente sin código de servicio">
              El socio de negocio no tiene en SAP el ID adicional de 2 dígitos. Pídale a quien administra los clientes que lo registre antes de crear la oferta.
            </Alert>
          )}
          {coding && coding.clientCode && !coding.sites.length && (
            <Alert color="red" variant="light" title="Sede sin código">
              El cliente no tiene sedes con código: en SAP, ninguna dirección de entrega tiene &quot;Nombre de dirección 2&quot; de 2 dígitos.
            </Alert>
          )}
          {coding && coding.duplicates.length > 0 && (
            <Alert color="red" variant="light" title="Códigos de sede repetidos">
              En SAP hay varias direcciones de entrega de este cliente con el mismo código de sede ({coding.duplicates.join(', ')}). Corrija &quot;Nombre de dirección 2&quot; antes de crear la oferta.
            </Alert>
          )}
          {coding && coding.invalid.length > 0 && (
            <Alert color="orange" variant="light" p="xs">
              Direcciones con un código de sede no válido (debe tener 2 dígitos): {coding.invalid.map((x) => `${x.shipToCode} ("${x.value}")`).join(', ')}. No aparecen en la lista.
            </Alert>
          )}
          <Group grow align="flex-start">
            <Select
              label={<>Sede <Text span c="red">*</Text></>}
              description={coding?.clientCode ? `Código de cliente ${coding.clientCode}. La sede define la dirección de entrega y el código de servicio.` : undefined}
              placeholder={coding?.sites.length ? 'Elija la sede' : 'El cliente no tiene sedes con código'}
              data={(coding?.sites ?? []).map((x) => ({ value: x.shipToCode, label: `${x.siteCode} · ${x.shipToCode}${x.city ? ` · ${x.city}` : ''}` }))}
              value={selectedSite ? selectedSite.shipToCode : null}
              onChange={(v) => setShipTo(v ?? '')}
              disabled={!coding?.sites.length}
              searchable
              comboboxProps={{ withinPortal: true, zIndex: 1100 }}
              error={errorFor('ShipToCode') ?? (tried && !selectedSite ? 'Obligatorio' : undefined)}
              aria-label="Sede"
            />
            <div>
              <Text size="xs" c="dimmed">Dirección de entrega</Text>
              <Text size="sm">{selectedAddress ? [selectedAddress.Street, selectedAddress.Block, selectedAddress.City, selectedAddress.County, selectedAddress.Country].filter(Boolean).join(' · ') : selectedSite ? [selectedSite.street, selectedSite.city].filter(Boolean).join(' · ') : '—'}</Text>
            </div>
          </Group>
        </Stack>
      )}
      {cardCode && cardName && !layout.showSiteSelect && (
        <Group grow align="flex-start">
          <Select
            label={<>Punto de entrega {addresses.length > 0 && <Text span c="red">*</Text>}</>}
            placeholder={addresses.length ? 'Elija el punto de entrega' : 'El cliente no tiene direcciones de envío en SAP'}
            data={addresses.map((a) => ({ value: a.AddressName, label: `${a.AddressName}${a.City ? ` · ${a.City}` : ''}${a.isDefault ? ' (por defecto)' : ''}` }))}
            value={shipTo || null}
            onChange={(v) => setShipTo(v ?? '')}
            disabled={!addresses.length}
            searchable
            comboboxProps={{ withinPortal: true, zIndex: 1100 }}
            error={tried && addresses.length > 0 && !shipTo ? 'Obligatorio' : undefined}
          />
          <div>
            <Text size="xs" c="dimmed">Dirección de entrega</Text>
            <Text size="sm">{selectedAddress ? [selectedAddress.Street, selectedAddress.Block, selectedAddress.City, selectedAddress.County, selectedAddress.Country].filter(Boolean).join(' · ') : '—'}</Text>
          </div>
        </Group>
      )}
      {autoSubject !== 'OV' && (
        <Text size="sm">
          <Text span c="dimmed">Asunto de la solicitud: </Text>
          {autoSubject}
        </Text>
      )}
      <Text size="xs" c="dimmed">
        Consejo: escriba * y Enter (o use la lupa) en cliente, artículo o bodega para abrir la búsqueda ampliada, como en SAP.
      </Text>
      <Group grow align="flex-start">
        <Textarea label="Comentario SAP (para el cliente)" description="Sale en el documento del cliente." placeholder="Algún comentario para el cliente" autosize minRows={2} maxLength={254} value={comments} onChange={(e) => setComments(e.currentTarget.value)} />
        <Textarea label="Comentario interno (bodega)" description="Solo para la bodega; no lo ve el cliente." placeholder="Lotes sugeridos, enviar a, etc." autosize minRows={2} maxLength={254} value={interComments} onChange={(e) => setInterComments(e.currentTarget.value)} />
        <Textarea label="Observaciones de empaque" description="Indicaciones para el despacho." autosize minRows={2} maxLength={254} value={pickRemark} onChange={(e) => setPickRemark(e.currentTarget.value)} />
      </Group>
      <div>
        <Group gap="xs" align="center" mb={4}>
          <Text fw={600} size="sm">Anexos</Text>
          <FileButton multiple accept={SALES_ATTACHMENT_ACCEPT} onChange={(f) => f && addAnnexes(f)}>
            {(props) => <Button {...props} size="xs" variant="light" leftSection={<IconPaperclip size={14} />}>Agregar anexos</Button>}
          </FileButton>
          <Text size="xs" c="dimmed">PDF, imagen, Excel o Word; máximo 10 archivos de 10 MB. Van a SAP con la oferta y pasan al pedido.</Text>
        </Group>
        {savedAnnexes.length > 0 && (
          <Group gap={6} mb={4}>
            <Text size="xs" c="dimmed">Ya en SAP:</Text>
            {savedAnnexes.map((a) => (
              <Badge key={a.line} variant="light" color="gray" component="a" href={`/api/sales/attachments/file?companyId=${companyId}&docEntry=${editDocEntry}&line=${a.line}`} target="_blank" style={{ cursor: 'pointer', textTransform: 'none' }}>
                {a.name}
              </Badge>
            ))}
          </Group>
        )}
        {annexes.length > 0 && (
          <Stack gap={2}>
            {annexes.map((f, k) => (
              <Group key={`${f.name}-${k}`} gap={6} wrap="nowrap">
                <IconPaperclip size={14} />
                <Text size="xs">{f.name}</Text>
                {sapSafeFilename(f.name) !== f.name && <Text size="xs" c="dimmed">se guarda como {sapSafeFilename(f.name)}</Text>}
                <ActionIcon size="xs" variant="subtle" color="red" aria-label={`Quitar ${f.name}`} onClick={() => setAnnexes((prev) => prev.filter((_, j) => j !== k))}>
                  <IconX size={12} />
                </ActionIcon>
              </Group>
            ))}
          </Stack>
        )}
      </div>

      <div>
        <Group justify="space-between" align="flex-end" mb={6} wrap="wrap" gap="xs">
          <Text fw={600} size="sm">
            Artículos · {lines.filter((l) => !empty(l.ItemCode)).length} línea(s) · Total {money(total)}
          </Text>
          <Group gap="xs" align="flex-end" wrap="wrap">
            <div style={{ width: 180 }}>
              <SapLookupInput size="xs" companyId={companyId} endpoint="/api/sales/lookup" kind="warehouse" value={bulkWh}
                onChange={(v) => setBulkWh(v)} onSelect={(o) => setBulkWh(o.value)} ariaLabel="Bodega para varias líneas" />
            </div>
            <Button size="xs" variant="light" disabled={!bulkWh.trim() || !missingWarehouseCount} onClick={() => assignWarehouse(bulkWh, true)}>
              Asignar a las líneas sin bodega{missingWarehouseCount ? ` (${missingWarehouseCount})` : ''}
            </Button>
            <Button size="xs" variant="subtle" disabled={!bulkWh.trim()} onClick={() => assignWarehouse(bulkWh, false)}>
              A todas
            </Button>
          </Group>
        </Group>
        {transport.enabled && (
          <div style={{ marginBottom: 6 }}>
            <TransportSummary types={lines.filter((l) => !empty(l.ItemCode)).map((l) => transport.items[String(l.ItemCode).trim()]?.transport)} />
          </div>
        )}
        {missingWarehouseCount > 0 && (
          <Alert color="orange" variant="light" p="xs" mb={6}>
            {missingWarehouseCount} línea(s) sin bodega. Elija la bodega arriba y use Asignar a las líneas sin bodega.
          </Alert>
        )}
        <ScrollArea type="auto" offsetScrollbars>
          <Table withTableBorder withColumnBorders verticalSpacing={4} horizontalSpacing={6} style={{ minWidth: transport.enabled ? 1200 : 1100 }}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th style={{ width: 36 }}>#</Table.Th>
                <Table.Th style={{ minWidth: 220 }}>Artículo <Text span c="red">*</Text></Table.Th>
                <Table.Th style={{ minWidth: 220 }}>Descripción</Table.Th>
                {transport.enabled && <Table.Th style={{ minWidth: 100 }}>Transporte</Table.Th>}
                <Table.Th style={{ minWidth: 110 }}>Cantidad <Text span c="red">*</Text></Table.Th>
                <Table.Th style={{ minWidth: 140 }}>Precio de lista</Table.Th>
                <Table.Th style={{ minWidth: 140 }}>Precio <Text span c="red">*</Text></Table.Th>
                {layout.discountMode !== 'none' && <Table.Th style={{ minWidth: 100 }}>Descuento %</Table.Th>}
                <Table.Th style={{ minWidth: 130, textAlign: 'right' }}>Total línea</Table.Th>
                <Table.Th style={{ minWidth: 150 }}>Bodega <Text span c="red">*</Text></Table.Th>
                <Table.Th style={{ minWidth: 130 }}>IVA</Table.Th>
                <Table.Th style={{ width: 40 }} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {lines.slice(pageStart, pageStart + LINES_PER_PAGE).map((l, j) => {
                const i = pageStart + j;
                return (
                <Table.Tr key={i}>
                  <Table.Td>
                    <Text size="xs" fw={600}>{i + 1}</Text>
                  </Table.Td>
                  <Table.Td style={{ verticalAlign: 'top' }}>
                    <SapLookupInput
                      size="xs"
                      companyId={companyId}
                      endpoint="/api/sales/lookup"
                      kind="item"
                      value={String(l.ItemCode ?? '')}
                      onChange={(v) => setLine(i, { ItemCode: v })}
                      onSelect={(o) => {
                        setLine(i, { ItemCode: o.value, ItemDescription: o.fill?.ItemDescription, ...(o.fill?.WarehouseCode ? { WarehouseCode: o.fill.WarehouseCode } : {}), UnitPrice: undefined });
                        loadPrice(i, o.value);
                      }}
                      error={errorFor(`DocumentLines[${i}].ItemCode`) ?? (tried && empty(l.ItemCode) ? 'Obligatorio' : undefined)}
                      ariaLabel={`Artículo línea ${i + 1}`}
                      onExpand={(q) => setSearch({ kind: 'item', line: i, q, cardCode: cardCode || undefined })}
                    />
                  </Table.Td>
                  <Table.Td>
                    {opts.descripcionEditable && l.ItemCode ? (
                      <TextInput size="xs" value={layout.showServiceCode ? stripServiceCode(l.ItemDescription) : l.ItemDescription ?? ''} maxLength={189} onChange={(e) => setLine(i, { ItemDescription: e.currentTarget.value })}
                        aria-label={`Descripción línea ${i + 1}`} description="Editable: así queda en la oferta y el pedido" />
                    ) : (
                      <Text size="xs">{layout.showServiceCode ? stripServiceCode(l.ItemDescription) : l.ItemDescription ?? ''}</Text>
                    )}
                    {layout.showServiceCode && !empty(l.ItemCode) && (() => {
                      const c = lineCode(l);
                      return c.code
                        ? <Text size="xs" fw={600} c="teal" aria-label={`Código de servicio línea ${i + 1}`}>Código de servicio: {c.code}</Text>
                        : <Text size="xs" c="orange">Sin código de servicio: {c.problem}</Text>;
                    })()}
                    {l.aiNote && <Text size="xs" c={String(l.aiNote).startsWith('Revisar') ? 'orange' : 'violet'}>✨ {l.aiNote}</Text>}
                    {l.ItemCode && l.ItemDescription && (
                      <Group gap={4}>
                        <Button size="compact-xs" variant="subtle" onClick={() => setSearch({ kind: 'warehouse_stock', line: i, itemCode: l.ItemCode })}>
                          Stock por bodega
                        </Button>
                        <Button size="compact-xs" variant="subtle" onClick={() => setSearch({ kind: 'batches', line: i, itemCode: l.ItemCode })}>
                          Lotes
                        </Button>
                      </Group>
                    )}
                  </Table.Td>
                  {transport.enabled && (
                    <Table.Td style={{ verticalAlign: 'top' }}>
                      {l.ItemCode ? <TransportBadge info={transport.items[String(l.ItemCode).trim()]} /> : null}
                    </Table.Td>
                  )}
                  <Table.Td style={{ verticalAlign: 'top' }}>
                    <NumberInput size="xs" min={0} allowNegative={false} thousandSeparator="." decimalSeparator="," value={l.Quantity ?? ''} onChange={(v) => setLine(i, { Quantity: v })}
                      error={errorFor(`DocumentLines[${i}].Quantity`) ?? (tried && !(Number(l.Quantity) > 0) ? 'Obligatorio' : undefined)} aria-label={`Cantidad línea ${i + 1}`} />
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" c="dimmed">{l.ListPrice != null ? Number(l.ListPrice).toLocaleString('es-CO') : cardCode ? '—' : 'Elija el cliente'}</Text>
                  </Table.Td>
                  <Table.Td style={{ verticalAlign: 'top' }}>
                    <NumberInput size="xs" min={0} allowNegative={false} thousandSeparator="." decimalSeparator="," value={l.UnitPrice ?? ''} onChange={(v) => setLine(i, { UnitPrice: v })}
                      error={errorFor(`DocumentLines[${i}].UnitPrice`) ?? (tried && empty(l.UnitPrice) ? 'Obligatorio' : undefined)} aria-label={`Precio línea ${i + 1}`} />
                    {l.ListPrice != null && l.UnitPrice !== '' && l.UnitPrice != null && Number(l.UnitPrice) !== Number(l.ListPrice) && (
                      <Text size="xs" c="orange">Distinto a la lista: puede requerir autorización de precio</Text>
                    )}
                  </Table.Td>
                  {layout.discountMode === 'automatic' && (
                    <Table.Td style={{ verticalAlign: 'top' }}>
                      <Text size="sm" pt={6} aria-label={`Descuento línea ${i + 1}`}>{empty(l.ItemCode) ? '—' : `${lineDiscount(l).toLocaleString('es-CO')} %`}</Text>
                      <Text size="xs" c="dimmed">Automático</Text>
                    </Table.Td>
                  )}
                  {layout.discountMode === 'manual' && (
                    <Table.Td style={{ verticalAlign: 'top' }}>
                      <NumberInput size="xs" min={0} max={100} clampBehavior="strict" allowNegative={false} decimalScale={2} decimalSeparator="," suffix=" %"
                        value={l.DiscountPercent ?? ''} onChange={(v) => setLine(i, { DiscountPercent: v })}
                        error={errorFor(`DocumentLines[${i}].DiscountPercent`)} aria-label={`Descuento línea ${i + 1}`} />
                    </Table.Td>
                  )}
                  <Table.Td style={{ verticalAlign: 'top', textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <Text size="sm" fw={500} pt={6}>{lineTotal(l) ? money(lineTotal(l)) : '—'}</Text>
                  </Table.Td>
                  <Table.Td style={{ verticalAlign: 'top' }}>
                    <SapLookupInput size="xs" companyId={companyId} endpoint="/api/sales/lookup" kind="warehouse" value={String(l.WarehouseCode ?? '')}
                      onChange={(v) => setLine(i, { WarehouseCode: v })} onSelect={(o) => setLine(i, { WarehouseCode: o.value })}
                      error={errorFor(`DocumentLines[${i}].WarehouseCode`) ?? (tried && empty(l.WarehouseCode) ? 'Obligatorio' : undefined)} ariaLabel={`Bodega línea ${i + 1}`}
                      onExpand={() => (l.ItemCode ? setSearch({ kind: 'warehouse_stock', line: i, itemCode: l.ItemCode }) : toast.error('Elija primero el artículo para ver su stock por bodega.'))} />
                  </Table.Td>
                  <Table.Td style={{ verticalAlign: 'top' }}>
                    {/* Solo lectura: el IVA viene parametrizado en SAP (artículo / socio de negocio). */}
                    <Text size="xs" c={l.TaxCode ? undefined : 'dimmed'} pt={6}>{l.TaxCode || 'Lo asigna SAP'}</Text>
                  </Table.Td>
                  <Table.Td style={{ verticalAlign: 'top' }}>
                    <ActionIcon variant="subtle" color="red" disabled={lines.length === 1} onClick={() => setLines((p) => p.filter((_, j) => j !== i))} aria-label={`Quitar línea ${i + 1}`}>
                      <IconTrash size={16} />
                    </ActionIcon>
                  </Table.Td>
                </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </ScrollArea>
        {linePages > 1 && (
          <Group justify="center" mt="xs" gap="xs">
            <Pagination size="sm" total={linePages} value={curPage} onChange={setLinePage} />
            <Text size="xs" c="dimmed">Líneas {pageStart + 1}–{Math.min(pageStart + LINES_PER_PAGE, lines.length)} de {lines.length}</Text>
          </Group>
        )}
        <Group justify="space-between" mt="sm">
          <Group gap="xs">
            <Button variant="light" leftSection={<IconPlus size={16} />} onClick={() => { setLines((p) => [...p, {}]); setLinePage(Math.ceil((lines.length + 1) / LINES_PER_PAGE)); }}>
              Agregar artículo
            </Button>
            <Button variant="subtle" leftSection={<IconFileSpreadsheet size={16} />} loading={importing} onClick={() => (cardCode ? fileRef.current?.click() : toast.error('Elija primero el cliente.'))}>
              Cargar líneas desde Excel
            </Button>
            <Button variant="subtle" color="gray" leftSection={<IconDownload size={16} />} onClick={downloadTemplate}>
              Plantilla
            </Button>
            <input ref={fileRef} type="file" accept=".xlsx" hidden onChange={(e) => importExcel(e.currentTarget.files?.[0] ?? null)} />
          </Group>
          <Text fw={700}>Total del documento (antes de impuestos): {money(total)}</Text>
        </Group>
      </div>

      <Group justify="flex-end" style={{ position: 'sticky', bottom: 'var(--phone-tab-bar-h, 0px)', zIndex: 5, background: 'var(--mantine-color-body)', paddingTop: 8, paddingBottom: 8, borderTop: '1px solid var(--mantine-color-default-border)' }}>
        {editing ? (
          <Button leftSection={<IconSend size={16} />} onClick={submit} loading={saving} disabled={!cardCode}>
            Guardar cambios del borrador
          </Button>
        ) : (
          <>
        <Stack gap={2} mr="md">
          <SegmentedControl
            size="xs"
            value={modo}
            onChange={(v) => setModo(v as Modo)}
            data={[
              { value: 'enviar', label: 'Enviar a autorización' },
              { value: 'borrador', label: 'Guardar borrador' },
              ...(opts.pedidoDirecto ? [{ value: 'directo', label: 'Pedido directo' }] : []),
            ]}
          />
          <Text size="xs" c="dimmed">
            {modo === 'enviar' ? 'Entra al flujo: revisa precio y cupo y pide las autorizaciones' : modo === 'borrador' ? 'Queda en SAP en estado borrador, como en SAPSEND' : 'Crea el pedido en SAP sin autorizaciones'}
          </Text>
        </Stack>
        <Button leftSection={<IconSend size={16} />} onClick={submit} loading={saving} disabled={!cardCode} color={modo === 'borrador' ? 'gray' : undefined}>
          {modo === 'enviar' ? 'Crear oferta y enviar' : modo === 'borrador' ? 'Guardar borrador' : 'Crear pedido directo'}
        </Button>
          </>
        )}
      </Group>
      {search && (
        <SalesSearchModal
          opened
          onClose={() => setSearch(null)}
          companyId={companyId}
          kind={search.kind}
          initialQuery={search.q ?? ''}
          itemCode={search.itemCode}
          cardCode={search.cardCode}
          onSelect={(r) => {
            if (search.kind === 'customer') {
              setCardCode(String(r.CardCode));
              setCardName(String(r.CardName ?? ''));
              loadCustomer(String(r.CardCode));
            } else if (search.kind === 'item' && search.line != null) {
              const i = search.line;
              setLine(i, { ItemCode: String(r.ItemCode), ItemDescription: String(r.ItemName ?? ''), ...(r.DefaultWarehouse ? { WarehouseCode: String(r.DefaultWarehouse) } : {}), UnitPrice: undefined });
              loadPrice(i, String(r.ItemCode));
            } else if (search.kind === 'warehouse_stock' && search.line != null) {
              setLine(search.line, { WarehouseCode: String(r.WarehouseCode) });
            }
          }}
        />
      )}
    </Stack>
  );
}
