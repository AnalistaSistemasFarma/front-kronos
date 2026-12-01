/**
 * Display-only formatter for peso amounts in the sales screens.
 *
 * Unit prices derived from a box price (e.g. 12.650.909 / 120) carry long
 * fractions that make the review tables hard to read. This rounds to whole
 * pesos (half away from zero) with Colombian thousands separators.
 * It never changes the value used for calculations or sent to SAP.
 */
export function formatWholePesos(value: unknown): string {
  if (value == null || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const rounded = Math.sign(n) * Math.round(Math.abs(n));
  return `$ ${(rounded === 0 ? 0 : rounded).toLocaleString('es-CO', { maximumFractionDigits: 0 })}`;
}
