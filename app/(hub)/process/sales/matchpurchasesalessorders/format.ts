
export function formatDate(raw: unknown): string {
  if (!raw) return '—';
  const text = String(raw);
  const [y, m, d] = text.slice(0, 10).split('-');
  return y && m && d ? `${d}-${m}-${y}` : text;
}

export function formatMoney(value: unknown, currency?: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const cur = currency == null ? '' : String(currency).trim();
  const code = !cur || cur === '$' ? 'COP' : cur.toUpperCase();
  try {
    return new Intl.NumberFormat('es-CO', { style: 'currency', currency: code, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${cur} ${n.toLocaleString('es-CO')}`.trim();
  }
}

export function formatNumber(value: unknown, maximumFractionDigits = 2): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits }) : '—';
}

export function sapText(value: unknown): string {
  if (value === null || value === undefined) return '—';
  const text = String(value).replace(/\r\n?/g, '\n').trim();
  return text === '' ? '—' : text;
}
