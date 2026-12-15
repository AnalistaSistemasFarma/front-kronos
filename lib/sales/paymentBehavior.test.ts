import { describe, expect, it } from 'vitest';
import { toOpenInvoices } from './credit';
import { overdueProfile, paymentBehavior, toOpenCreditNotes, toPaymentRow, yearStart, type InvoiceDates } from './paymentBehavior';

describe('payment behavior', () => {
  it('reads cash + transfer + checks and only invoice lines', () => {
    const p = toPaymentRow({
      DocNum: 31438, DocDate: '2026-01-27T00:00:00Z', CashSum: 100, TransferSum: 1000, PaymentChecks: [{ CheckSum: 50 }],
      PaymentInvoices: [
        { DocEntry: 84277, SumApplied: 900, InvoiceType: 'it_Invoice' },
        { DocEntry: 707266, SumApplied: 0.07, InvoiceType: 'it_JournalEntry' },
      ],
    });
    expect(p).toEqual({ docNum: 31438, date: '2026-01-27', amount: 1150, invoices: [{ docEntry: 84277, applied: 900 }] });
  });

  it('current year collections, monthly average over the months elapsed, real days to pay', () => {
    const dates = new Map<number, InvoiceDates>([
      [1, { docDate: '2026-01-01', dueDate: '2026-03-02' }], // 60-day term
      [2, { docDate: '2026-02-01', dueDate: '2026-04-02' }],
    ]);
    const b = paymentBehavior(
      [
        { docNum: 10, date: '2026-02-20', amount: 100, invoices: [{ docEntry: 1, applied: 100 }] }, // 50 days, on time
        { docNum: 11, date: '2026-06-01', amount: 300, invoices: [{ docEntry: 2, applied: 300 }] }, // 120 days, 60 late
        { docNum: 9, date: '2025-12-30', amount: 999, invoices: [] }, // previous year: out
      ],
      dates, yearStart('2026-06-15'), '2026-06-15'
    );
    expect(b.from).toBe('2026-01-01');
    expect(b.total).toBe(400);
    expect(b.count).toBe(2);
    expect(b.monthsElapsed).toBe(6);
    expect(b.monthlyAverage).toBe(66.67);
    expect(b.lastPayment).toEqual({ date: '2026-06-01', amount: 300, docNum: 11 });
    expect(b.months.map((m) => m.amount)).toEqual([0, 100, 0, 0, 0, 300]);
    expect(b.avgDaysToPay).toBe(102.5); // (100*50 + 300*120) / 400
    expect(b.avgDaysLate).toBe(45); // (300*60) / 400
    expect(b.pctOnTime).toBe(25);
    expect(b.avgTermDays).toBe(60);
  });

  it('without payments: zero totals and null averages', () => {
    const b = paymentBehavior([], new Map(), '2026-01-01', '2026-12-03');
    expect([b.total, b.count, b.monthsElapsed, b.lastPayment, b.avgDaysToPay]).toEqual([0, 0, 12, null, null]);
  });

  it('overdue days weighted by balance and open credit notes', () => {
    const open = toOpenInvoices([
      { DocNum: 1, DocDate: '2026-01-01', DocDueDate: '2026-11-23', DocTotal: 100, PaidToDate: 0 },
      { DocNum: 2, DocDate: '2026-01-01', DocDueDate: '2026-11-03', DocTotal: 300, PaidToDate: 0 },
      { DocNum: 3, DocDate: '2026-01-01', DocDueDate: '2026-12-08', DocTotal: 50, PaidToDate: 0 },
    ], '2026-12-03');
    expect(overdueProfile(open))
      .toEqual({ openCount: 3, overdueCount: 2, weightedDays: 25 });
    expect(toOpenCreditNotes([{ DocNum: 7686, DocDate: '2026-09-10', DocTotal: 13112587, PaidToDate: 0, Comments: 'SD-4831' }, { DocNum: 1, DocTotal: 5, PaidToDate: 5 }]))
      .toEqual([{ docNum: 7686, date: '2026-09-10', balance: 13112587, comments: 'SD-4831' }]);
  });
});
