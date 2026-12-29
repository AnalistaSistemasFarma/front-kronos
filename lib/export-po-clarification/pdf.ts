import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { ClarificationDetail } from './data';
import { ITEM_COLUMN_KEY } from './constants';

/** Printable clarification for the batch record. */
export async function buildClarificationPdf(detail: ClarificationDetail, resolved = false): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const supported = new Set(regular.getCharacterSet());
  const { row } = detail;
  const label = row.consecutive || `#${row.id}`;
  const final = resolved;
  doc.setTitle(`Aclaración de orden de compra ${row.po || label}`);

  const width = 595.28;
  const height = 841.89;
  const margin = 40;
  const content = width - margin * 2;
  const navy = rgb(0.067, 0.208, 0.384);
  const gray = rgb(0.35, 0.38, 0.43);
  const black = rgb(0.1, 0.1, 0.12);
  let page: PDFPage = doc.addPage([width, height]);
  let y = height - margin;

  const clean = (value: string) =>
    [...String(value ?? '').replace(/\r/g, '').replace(/\t/g, ' ').replace(/[–—]/g, '-')]
      .map((ch) => {
        if (ch === '\n' || supported.has(ch.codePointAt(0)!)) return ch;
        const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        return base && [...base].every((c) => supported.has(c.codePointAt(0)!)) ? base : '?';
      })
      .join('');

  const wrap = (value: string, font: PDFFont, size: number, max: number): string[] => {
    const lines: string[] = [];
    for (const paragraph of clean(value).split('\n')) {
      let line = '';
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const candidate = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, size) <= max) {
          line = candidate;
          continue;
        }
        if (line) {
          lines.push(line);
          line = '';
        }
        for (const ch of word) {
          if (font.widthOfTextAtSize(line + ch, size) > max && line) {
            lines.push(line);
            line = '';
          }
          line += ch;
        }
      }
      lines.push(line);
    }
    return lines;
  };

  const ensure = (needed: number) => {
    if (y - needed < 50) {
      page = doc.addPage([width, height]);
      y = height - margin;
    }
  };

  const text = (value: string, options: { size?: number; strong?: boolean; color?: ReturnType<typeof rgb> } = {}) => {
    const size = options.size ?? 10;
    const font = options.strong ? bold : regular;
    for (const line of wrap(value, font, size, content)) {
      ensure(size + 5);
      page.drawText(line, { x: margin, y: y - size, size, font, color: options.color ?? black });
      y -= size + 4;
    }
  };

  const heading = (value: string, level: 1 | 2 = 1) => {
    ensure(level === 1 ? 65 : 48);
    y -= 8;
    if (level === 1) {
      const lines = wrap(value, bold, 11, content - 12);
      const h = lines.length * 14 + 8;
      page.drawRectangle({ x: margin, y: y - h, width: content, height: h, color: navy });
      lines.forEach((line, i) =>
        page.drawText(line, { x: margin + 6, y: y - 15 - i * 14, size: 11, font: bold, color: rgb(1, 1, 1) })
      );
      y -= h + 6;
    } else {
      text(value, { size: 10, strong: true, color: navy });
      y -= 2;
    }
  };

  const labelWidth = 190;
  const pair = (name: string, value: string) => {
    const left = wrap(name, bold, 9, labelWidth - 12);
    const right = wrap(value || 'Sin diligenciar', regular, 9, content - labelWidth - 12);
    const count = Math.max(left.length, right.length);
    for (let i = 0; i < count; i++) {
      ensure(16);
      if (left[i]) page.drawText(left[i], { x: margin + 6, y: y - 10, size: 9, font: bold, color: black });
      if (right[i]) {
        page.drawText(right[i], {
          x: margin + labelWidth + 6,
          y: y - 10,
          size: 9,
          font: regular,
          color: value ? black : gray,
        });
      }
      y -= 12;
    }
    y -= 3;
    page.drawLine({
      start: { x: margin, y: y + 1 },
      end: { x: width - margin, y: y + 1 },
      thickness: 0.4,
      color: rgb(0.85, 0.87, 0.9),
    });
    y -= 2;
  };

  text('GCV-04-FR-015 · Versión 8', { size: 10, strong: true, color: navy });
  text('Aclaración de la orden de compra - Exportaciones', { size: 16, strong: true, color: navy });
  text(`${row.company ? row.company + ' · ' : ''}Solicitud ${label}`, { color: gray });
  text(`Estado: ${row.status || (row.open ? 'Abierta' : 'Cerrada')}${final ? '' : ' · Documento preliminar'}`, {
    strong: true,
    color: final ? rgb(0.1, 0.45, 0.2) : rgb(0.65, 0.35, 0),
  });

  heading('Datos de la orden de compra');
  pair('No. orden de compra del cliente', row.po);
  pair('Cliente', row.customer);
  pair('Fecha de la orden de compra', row.poDate);
  pair('Fecha requerida para despacho', row.shipDate || 'Inmediato');
  pair('Lugar de entrega', row.deliveryPlace);
  pair('Incoterm', row.incoterm);
  pair('País', row.country);
  pair('Elaboró', row.requester ?? '');

  if (!detail.grid.length) {
    heading('Productos');
    text('La solicitud aún no tiene productos registrados.', { color: gray });
  }
  detail.grid.forEach((g, index) => {
    heading(`Producto ${index + 1}: ${g.product[ITEM_COLUMN_KEY] || 'Sin artículo'}`);
    heading('Comercial exterior', 2);
    for (const c of detail.productColumns) {
      if (c.key !== ITEM_COLUMN_KEY) pair(c.label, g.product[c.key] ?? '');
    }
    for (const s of detail.sections) {
      const key = `${s.area} · ${s.title}`;
      heading(key, 2);
      const entries = g.sections[key] ?? [];
      if (!entries.length) {
        text('Sin diligenciar', { size: 9, color: gray });
        continue;
      }
      entries.forEach((entry, j) => {
        if (entries.length > 1) text(`Registro ${j + 1}`, { size: 9, strong: true, color: gray });
        for (const c of s.columns) pair(c.label, entry[c.key] ?? '');
      });
    }
  });

  if (detail.fields.length) {
    heading('Observaciones y fechas');
    for (const f of detail.fields) pair(`${f.area} · ${f.label}`, f.value);
  }

  if (detail.unmatched.length) {
    heading('Datos sin artículo de la orden');
    for (const u of detail.unmatched) {
      heading(u.section, 2);
      const section = detail.sections.find((s) => `${s.area} · ${s.title}` === u.section);
      for (const entry of u.rows) {
        pair('Artículo', entry[ITEM_COLUMN_KEY] ?? '');
        for (const c of section?.columns ?? []) pair(c.label, entry[c.key] ?? '');
      }
    }
  }

  heading('Seguimiento por área');
  const states = { done: 'Hecha', in_progress: 'En curso', pending: 'Pendiente', cancelled: 'Cancelada' };
  for (const t of detail.tasks) {
    const date = t.resolvedAt
      ? new Date(t.resolvedAt).toLocaleDateString('es-CO', { timeZone: 'America/Bogota' })
      : '';
    pair(t.task, [t.assignee || 'Sin responsable', states[t.state], date].filter(Boolean).join(' · '));
  }

  const pages = doc.getPages();
  const generated = new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' });
  pages.forEach((p, i) => {
    p.drawText(clean(`${label} · Generado ${generated}`), { x: margin, y: 25, size: 8, font: regular, color: gray });
    const footer = `Página ${i + 1} de ${pages.length}`;
    p.drawText(footer, {
      x: width - margin - regular.widthOfTextAtSize(footer, 8),
      y: 25,
      size: 8,
      font: regular,
      color: gray,
    });
  });
  return doc.save();
}
