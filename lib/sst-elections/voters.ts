import { MAX_VOTERS_PER_LOAD } from './constants';

/**
 * Enabled voters of an election: identification on the public form (document number + full name) and the
 * load of the list that SST pastes from Excel. Pure functions (unit tested).
 */

/** Document number (cédula) with digits only: 5 to 12 digits, or null. */
export function normalizeDocument(value: unknown): string | null {
  const digits = String(value ?? '').replace(/[\s.\-]/g, '');
  return /^\d{5,12}$/.test(digits) ? digits : null;
}

/** Lowercase name words without accents or punctuation. */
export function nameWords(value: unknown): string[] {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-zñ\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

/**
 * Does the name typed by the voter match the one in the list? At least two words (first name and surname)
 * and every typed word must be one of the listed words, so «Juan Fonseca» matches «JUAN ESTEBAN FONSECA
 * RODRÍGUEZ» but «Juan Pérez» does not. Second factor besides the document number.
 */
export function nameMatches(typed: unknown, listed: unknown): boolean {
  const t = nameWords(typed);
  const l = new Set(nameWords(listed));
  if (t.length < 2 || l.size === 0) return false;
  return t.every((w) => l.has(w));
}

export function normalizeEmail(value: unknown): string | null {
  const v = String(value ?? '').trim().toLowerCase();
  if (!v) return null;
  return v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
}

export type VoterRow = { document: string; fullName: string; email: string | null; area: string | null };

/**
 * Rows pasted from Excel (tab, semicolon or comma separated): document, full name, e-mail (optional),
 * area (optional). A header row is skipped. Repeated documents keep the first row.
 */
export function parseVoterRows(text: string): { rows: VoterRow[]; errors: string[] } {
  const rows: VoterRow[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  const lines = String(text ?? '').split(/\r?\n/);
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    const cells = line.split(sep).map((c) => c.trim());
    const document = normalizeDocument(cells[0]);
    if (!document) {
      if (index === 0) return; // header
      errors.push(`Fila ${index + 1}: la cédula «${cells[0] ?? ''}» no es válida.`);
      return;
    }
    const fullName = (cells[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 150);
    if (nameWords(fullName).length < 2) {
      errors.push(`Fila ${index + 1}: falta el nombre completo.`);
      return;
    }
    if (seen.has(document)) {
      errors.push(`Fila ${index + 1}: la cédula ${document} está repetida.`);
      return;
    }
    if (rows.length >= MAX_VOTERS_PER_LOAD) {
      errors.push(`Se cargan máximo ${MAX_VOTERS_PER_LOAD} votantes por vez.`);
      return;
    }
    seen.add(document);
    const rawEmail = cells[2] ?? '';
    const email = normalizeEmail(rawEmail);
    if (rawEmail && !email) errors.push(`Fila ${index + 1}: el correo «${rawEmail}» no es válido; se cargó sin correo.`);
    rows.push({ document, fullName, email, area: (cells[3] ?? '').trim().slice(0, 120) || null });
  });
  return { rows, errors };
}

/** Last digits of a document for lists (****4567). */
export function maskDocument(document: string): string {
  return document.length <= 4 ? document : `${'•'.repeat(Math.min(4, document.length - 4))}${document.slice(-4)}`;
}
