/**
 * Customer payment behavior for the credit authorization (Nicolás Rivera, 2026-12-03, based on the portfolio
 * analysis of J.L. Gutiérrez, «Analisis-Cartera-4-Clientes-Farmalogica-2026-11-26»):
 *  - collections of the current year up to today (rule J.L. Gutiérrez 2026-11-11: current year, not 12 months):
 *    non-cancelled incoming payments, cash + transfer + checks; monthly average = total / months elapsed (the
 *    current month counts, partial);
 *  - number of payments, last payment, collections per month;
 *  - real days to pay: per invoice paid this year, payment date − invoice date, weighted by the amount applied;
 *    also days after the due date and the share paid on time;
 *  - weighted overdue days of the open invoices (by balance) and open credit notes.
 * PURE: the route reads SAP and calls these helpers.
 */
import type { OpenInvoice } from './credit';

export interface PaymentRow {
  docNum: number;
  date: string;
  /** Cash + transfer + checks. */
  amount: number;
  /** Invoices crossed by this payment: invoice DocEntry and amount applied. */
  invoices: { docEntry: number; applied: number }[];
}

export interface InvoiceDates {
  docDate: string;
  dueDate: string;
}

export interface MonthTotal {
  month: string;
  amount: number;
  count: number;
}

export interface PaymentBehavior {
  from: string;
  to: string;
  monthsElapsed: number;
  total: number;
  count: number;
  monthlyAverage: number;
  lastPayment: { date: string; amount: number; docNum: number } | null;
  months: MonthTotal[];
  /** Weighted by the amount applied; null when no invoice was paid in the period. */
  avgDaysToPay: number | null;
  avgDaysLate: number | null;
  /** % of the applied amount paid on or before the due date. */
  pctOnTime: number | null;
  /** Average agreed term of the paid invoices (due date − invoice date). */
  avgTermDays: number | null;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const days = (from: string, to: string) => Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86400000);

/** First day of the current year for the given date (YYYY-MM-DD). PURE. */
export function yearStart(today: string): string {
  return `${today.slice(0, 4)}-01-01`;
}

/** Incoming payment from the Service Layer → amount (cash + transfer + checks) and crossed invoices. PURE. */
export function toPaymentRow(p: Record<string, unknown>): PaymentRow {
  const checks = Array.isArray(p.PaymentChecks) ? (p.PaymentChecks as Record<string, unknown>[]) : [];
  const lines = Array.isArray(p.PaymentInvoices) ? (p.PaymentInvoices as Record<string, unknown>[]) : [];
  return {
    docNum: Number(p.DocNum ?? p.DocEntry ?? 0),
    date: String(p.DocDate ?? '').slice(0, 10),
    amount: r2(Number(p.CashSum ?? 0) + Number(p.TransferSum ?? 0) + checks.reduce((a, c) => a + Number(c.CheckSum ?? 0), 0)),
    invoices: lines
      .filter((l) => l.InvoiceType === 'it_Invoice' && Number(l.SumApplied ?? 0) > 0)
      .map((l) => ({ docEntry: Number(l.DocEntry), applied: Number(l.SumApplied) })),
  };
}

/** Payment behavior of the period [from, to]. `invoiceDates` holds the paid invoices (by DocEntry). PURE. */
export function paymentBehavior(payments: PaymentRow[], invoiceDates: Map<number, InvoiceDates>, from: string, to: string): PaymentBehavior {
  const inPeriod = payments.filter((p) => p.date >= from && p.date <= to).sort((a, b) => a.date.localeCompare(b.date) || a.docNum - b.docNum);
  const monthsElapsed = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
  const months: MonthTotal[] = [];
  for (let k = 0; k < monthsElapsed; k++) {
    const d = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1 + k, 1));
    const month = d.toISOString().slice(0, 7);
    const xs = inPeriod.filter((p) => p.date.startsWith(month));
    months.push({ month, amount: r2(xs.reduce((a, p) => a + p.amount, 0)), count: xs.length });
  }
  const total = r2(inPeriod.reduce((a, p) => a + p.amount, 0));
  const last = inPeriod[inPeriod.length - 1];

  let w = 0;
  let wDays = 0;
  let wLate = 0;
  let wOnTime = 0;
  let wTerm = 0;
  for (const p of inPeriod) {
    for (const inv of p.invoices) {
      const d = invoiceDates.get(inv.docEntry);
      if (!d?.docDate) continue;
      const due = d.dueDate || d.docDate;
      const late = days(due, p.date);
      w += inv.applied;
      wDays += inv.applied * days(d.docDate, p.date);
      wLate += inv.applied * Math.max(0, late);
      wOnTime += late <= 0 ? inv.applied : 0;
      wTerm += inv.applied * days(d.docDate, due);
    }
  }
  return {
    from, to, monthsElapsed, total, count: inPeriod.length,
    monthlyAverage: monthsElapsed > 0 ? r2(total / monthsElapsed) : 0,
    lastPayment: last ? { date: last.date, amount: last.amount, docNum: last.docNum } : null,
    months,
    avgDaysToPay: w > 0 ? r1(wDays / w) : null,
    avgDaysLate: w > 0 ? r1(wLate / w) : null,
    pctOnTime: w > 0 ? r1((wOnTime / w) * 100) : null,
    avgTermDays: w > 0 ? r1(wTerm / w) : null,
  };
}

/** Overdue open invoices: count and days overdue weighted by balance. PURE. */
export function overdueProfile(invoices: OpenInvoice[]) {
  const overdue = invoices.filter((i) => i.diasVencida > 0);
  const balance = overdue.reduce((a, i) => a + i.pendiente, 0);
  return {
    openCount: invoices.length,
    overdueCount: overdue.length,
    weightedDays: balance > 0 ? r1(overdue.reduce((a, i) => a + i.pendiente * i.diasVencida, 0) / balance) : 0,
  };
}

export interface OpenCreditNote {
  docNum: number;
  date: string;
  balance: number;
  comments: string;
}

/** Open credit notes with a balance not yet crossed. PURE. */
export function toOpenCreditNotes(rows: Record<string, unknown>[]): OpenCreditNote[] {
  return rows
    .map((r) => ({
      docNum: Number(r.DocNum),
      date: String(r.DocDate ?? '').slice(0, 10),
      balance: r2(Number(r.DocTotal ?? 0) - Number(r.PaidToDate ?? 0)),
      comments: String(r.Comments ?? '').slice(0, 200),
    }))
    .filter((n) => n.balance > 0.009)
    .sort((a, b) => a.date.localeCompare(b.date));
}
