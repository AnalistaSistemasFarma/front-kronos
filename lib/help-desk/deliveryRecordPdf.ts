
import { PDFDocument, PDFFont, PDFImage, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import { brandName } from '../brand/config';

const hex = (h: string) =>
  rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);

const BRAND = hex('#1a3c6e');
const TEXT = hex('#1a1d21');
const MUTED = hex('#5c6370');
const BORDER = hex('#d8dee6');
const HEADER_FILL = hex('#f1f4f8');
const WHITE = hex('#ffffff');

// A4 portrait, in points.
const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 40;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

export interface DeliveryRecordPdfData {
  company: string;
  companyLogo?: string | null;
  deliveryDate: string;
  employeeName: string;
  idNumber: string;
  department: string;
  position: string;
  site: string;
  deliveredBy: string;
  equipment: {
    type: string;
    serial: string;
    tag: string;
    processor: string;
    model: string;
  };
  /** PNG/JPG data URL. */
  deliverySignature?: string | null;
  returnSignature?: string | null;
  returnDate?: string | null;
  receivedBy?: string | null;
}

export function deliveryRecordFileName(serial: string | null | undefined, id: number | string): string {
  const base = String(serial || id || 'activo')
    .trim()
    .replace(/[^\w.-]+/g, '_');
  return `acta-entrega-${base}.pdf`;
}

const CHAR_REPLACEMENTS: Record<string, string> = {
  '‘': "'",
  '’': "'",
  '“': '"',
  '”': '"',
  '–': '-',
  '—': '-',
  '…': '...',
  ' ': ' ',
};

function pdfSafe(value: unknown): string {
  const text = value == null ? '' : String(value);
  let out = '';
  for (const ch of text.replace(/[\r\t]/g, ' ')) {
    if (CHAR_REPLACEMENTS[ch] !== undefined) out += CHAR_REPLACEMENTS[ch];
    else if (ch === '\n' || (ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) <= 255)) out += ch;
  }
  return out;
}

const orDash = (value: unknown) => pdfSafe(value).trim() || '-';

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of pdfSafe(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      let piece = word;
      while (font.widthOfTextAtSize(piece, size) > maxWidth) {
        let cut = piece.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(piece.slice(0, cut), size) > maxWidth) cut -= 1;
        if (line) {
          lines.push(line);
          line = '';
        }
        lines.push(piece.slice(0, cut));
        piece = piece.slice(cut);
      }
      const candidate = line ? `${line} ${piece}` : piece;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) line = candidate;
      else {
        lines.push(line);
        line = piece;
      }
    }
    lines.push(line);
  }
  return lines;
}

export function loadImageAsPngDataUrl(src: string, maxSize = 600): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const width = img.naturalWidth || img.width || maxSize;
        const height = img.naturalHeight || img.height || maxSize;
        const scale = Math.min(1, maxSize / Math.max(width, height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function embedImage(doc: PDFDocument, dataUrl?: string | null): Promise<PDFImage | null> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;
  try {
    const bytes = Uint8Array.from(atob(dataUrl.split(',')[1] ?? ''), (c) => c.charCodeAt(0));
    return /^data:image\/jpe?g/i.test(dataUrl) ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
  } catch {
    return null;
  }
}

const LEGAL_TEXT = (company: string) =>
  'El colaborador ha sido informado y acepta que la titularidad de los equipos entregados y de la ' +
  'información en ellos contenida o que se llegue a procesar por parte del Colaborador(a), son de ' +
  `${company} por lo que se compromete a cumplir con las políticas establecidas por la empresa en ` +
  'cuanto al hardware, software e información y a restituir los equipos en las condiciones originales ' +
  'en que se recibe, en caso de que el equipo no sea devuelto en las mismas condiciones y el daño sea ' +
  'ocasionado por el colaborador el costo de la reparación deberá ser asumido por él, la información y ' +
  'demás elementos conexos deberán ser restituidos en las mismas condiciones recibidas, en caso de ' +
  'terminación del contrato de trabajo, reemplazo del equipo, u otra situación que aboque a su retiro.';

export async function buildDeliveryRecordPdf(data: DeliveryRecordPdfData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Acta de Entrega - ${pdfSafe(data.employeeName)}`);
  doc.setCreator(brandName());

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const company = pdfSafe(data.company).trim() || 'La empresa';

  let page: PDFPage = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  // Cursor: top of the next element (pdf-lib's origin is bottom-left).
  let y = PAGE_HEIGHT - MARGIN;

  const ensureSpace = (height: number) => {
    if (y - height >= MARGIN + 20) return;
    page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    y = PAGE_HEIGHT - MARGIN;
  };

  const drawParagraph = (text: string, size = 10, font = regular, color = TEXT, lineGap = 4) => {
    for (const line of wrapText(text, font, size, CONTENT_WIDTH)) {
      ensureSpace(size + lineGap);
      page.drawText(line, { x: MARGIN, y: y - size, size, font, color });
      y -= size + lineGap;
    }
  };

  const drawSectionTitle = (title: string) => {
    ensureSpace(24);
    y -= 6;
    page.drawText(pdfSafe(title), { x: MARGIN, y: y - 11, size: 11, font: bold, color: BRAND });
    y -= 18;
  };

  // 1. Header band.
  const bandHeight = 56;
  page.drawRectangle({ x: MARGIN, y: y - bandHeight, width: CONTENT_WIDTH, height: bandHeight, color: BRAND });
  page.drawText('Acta de Entrega', { x: MARGIN + 16, y: y - 26, size: 18, font: bold, color: WHITE });
  page.drawText(company, { x: MARGIN + 16, y: y - 44, size: 10, font: regular, color: WHITE });
  // Company logo on a white box at the right of the band, so dark logos stay visible.
  const logo = await embedImage(doc, data.companyLogo);
  if (logo) {
    const boxPadding = 4;
    const boxHeight = bandHeight - 12;
    const maxLogoWidth = 140;
    const scale = Math.min(maxLogoWidth / logo.width, (boxHeight - boxPadding * 2) / logo.height);
    const logoWidth = logo.width * scale;
    const logoHeight = logo.height * scale;
    const boxWidth = logoWidth + boxPadding * 2;
    const boxX = MARGIN + CONTENT_WIDTH - 8 - boxWidth;
    const boxY = y - bandHeight + 6;
    page.drawRectangle({ x: boxX, y: boxY, width: boxWidth, height: boxHeight, color: WHITE });
    page.drawImage(logo, {
      x: boxX + boxPadding,
      y: boxY + (boxHeight - logoHeight) / 2,
      width: logoWidth,
      height: logoHeight,
    });
  }
  y -= bandHeight + 18;

  // 2. Delivery date.
  page.drawText('Fecha de entrega:', { x: MARGIN, y: y - 10, size: 10, font: bold, color: TEXT });
  page.drawText(orDash(data.deliveryDate), {
    x: MARGIN + bold.widthOfTextAtSize('Fecha de entrega:', 10) + 6,
    y: y - 10,
    size: 10,
    font: regular,
    color: TEXT,
  });
  y -= 24;

  // 3. Intro.
  drawParagraph(
    `${company} hace entrega oficial de los equipos detallados, sobre los cuales se capacitó para su uso al colaborador:`
  );
  y -= 6;

  // 4. Employee data, 3 columns x 2 rows.
  drawSectionTitle('Datos del colaborador');
  const fields: Array<[string, string]> = [
    ['Apellidos y nombres', data.employeeName],
    ['Documento', data.idNumber],
    ['Departamento', data.department],
    ['Cargo', data.position],
    ['Sede', data.site],
    ['Entregado por', data.deliveredBy],
  ];
  const colWidth = CONTENT_WIDTH / 3;
  for (let row = 0; row < 2; row += 1) {
    const cells = fields.slice(row * 3, row * 3 + 3).map(([label, value]) => ({
      label,
      lines: wrapText(orDash(value), bold, 10, colWidth - 12),
    }));
    const rowHeight = 14 + Math.max(...cells.map((c) => c.lines.length)) * 13 + 8;
    ensureSpace(rowHeight);
    cells.forEach((cell, i) => {
      const x = MARGIN + i * colWidth;
      page.drawText(pdfSafe(cell.label), { x, y: y - 9, size: 8, font: regular, color: MUTED });
      cell.lines.forEach((line, j) => {
        page.drawText(line, { x, y: y - 23 - j * 13, size: 10, font: bold, color: TEXT });
      });
    });
    y -= rowHeight;
  }

  drawSectionTitle('Datos del equipo');
  const headers = ['Tipo Equipo', 'Serial', 'Etiqueta', 'Procesador', 'Modelo'];
  const values = [
    data.equipment.type,
    data.equipment.serial,
    data.equipment.tag,
    data.equipment.processor,
    data.equipment.model,
  ].map(orDash);
  const cellWidth = CONTENT_WIDTH / headers.length;
  const valueLines = values.map((v) => wrapText(v, regular, 9, cellWidth - 10));
  const headerHeight = 20;
  const bodyHeight = Math.max(...valueLines.map((l) => l.length)) * 12 + 10;
  ensureSpace(headerHeight + bodyHeight);
  headers.forEach((header, i) => {
    const x = MARGIN + i * cellWidth;
    page.drawRectangle({
      x,
      y: y - headerHeight,
      width: cellWidth,
      height: headerHeight,
      color: HEADER_FILL,
      borderColor: BORDER,
      borderWidth: 0.8,
    });
    page.drawText(header, { x: x + 5, y: y - 14, size: 9, font: bold, color: TEXT });
    page.drawRectangle({
      x,
      y: y - headerHeight - bodyHeight,
      width: cellWidth,
      height: bodyHeight,
      borderColor: BORDER,
      borderWidth: 0.8,
    });
    valueLines[i].forEach((line, j) => {
      page.drawText(line, { x: x + 5, y: y - headerHeight - 14 - j * 12, size: 9, font: regular, color: TEXT });
    });
  });
  y -= headerHeight + bodyHeight + 16;

  drawParagraph(LEGAL_TEXT(company), 9.5, regular, TEXT, 4);
  y -= 14;

  const [deliverySignature, returnSignature] = await Promise.all([
    embedImage(doc, data.deliverySignature),
    embedImage(doc, data.returnSignature),
  ]);
  const boxHeight = 110;
  const gap = 20;
  const boxWidth = (CONTENT_WIDTH - gap) / 2;
  ensureSpace(boxHeight + 50);
  const signatureColumns: Array<{ title: string; image: PDFImage | null; caption: string }> = [
    { title: 'Firma de entrega', image: deliverySignature, caption: `Entregado a: ${orDash(data.employeeName)}` },
    { title: 'Firma de devolución', image: returnSignature, caption: `Devuelto por: ${orDash(data.employeeName)}` },
  ];
  signatureColumns.forEach((col, i) => {
    const x = MARGIN + i * (boxWidth + gap);
    page.drawText(pdfSafe(col.title), { x, y: y - 10, size: 10, font: bold, color: TEXT });
    const boxTop = y - 18;
    page.drawRectangle({
      x,
      y: boxTop - boxHeight,
      width: boxWidth,
      height: boxHeight,
      borderColor: BORDER,
      borderWidth: 0.8,
    });
    if (col.image) {
      const scale = Math.min((boxWidth - 16) / col.image.width, (boxHeight - 16) / col.image.height, 1);
      const w = col.image.width * scale;
      const h = col.image.height * scale;
      page.drawImage(col.image, {
        x: x + (boxWidth - w) / 2,
        y: boxTop - boxHeight + (boxHeight - h) / 2,
        width: w,
        height: h,
      });
    }
    const caption = wrapText(col.caption, regular, 9, boxWidth)[0] ?? '';
    page.drawText(caption, {
      x: x + (boxWidth - regular.widthOfTextAtSize(caption, 9)) / 2,
      y: boxTop - boxHeight - 14,
      size: 9,
      font: regular,
      color: TEXT,
    });
  });
  y -= 18 + boxHeight + 28;

  if (data.returnDate) {
    drawSectionTitle('Devolución');
    ensureSpace(30);
    const halves: Array<[string, string]> = [
      ['Fecha de devolución', data.returnDate],
      ['Recibido por', data.receivedBy ?? ''],
    ];
    halves.forEach(([label, value], i) => {
      const x = MARGIN + i * (CONTENT_WIDTH / 2);
      page.drawText(label, { x, y: y - 9, size: 8, font: regular, color: MUTED });
      page.drawText(wrapText(orDash(value), bold, 10, CONTENT_WIDTH / 2 - 12)[0] ?? '-', {
        x,
        y: y - 23,
        size: 10,
        font: bold,
        color: TEXT,
      });
    });
    y -= 34;
  }

  const generatedAt = new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'America/Bogota',
  }).format(new Date());
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const footer = pdfSafe(
      `Generado desde ${brandName()} · ${generatedAt}${pages.length > 1 ? ` · Página ${i + 1} de ${pages.length}` : ''}`
    );
    p.drawLine({
      start: { x: MARGIN, y: MARGIN + 6 },
      end: { x: PAGE_WIDTH - MARGIN, y: MARGIN + 6 },
      thickness: 0.6,
      color: BORDER,
    });
    p.drawText(footer, { x: MARGIN, y: MARGIN - 6, size: 8, font: regular, color: MUTED });
  });

  return doc.save();
}
