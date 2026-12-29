import { describe, expect, it } from 'vitest';
import { parseInvoiceApproval } from '../data-catalog/purchase-cycle';
import { approvalTrace, commentError, INVOICE_COMMENT_MAX, INVOICE_TRACE_MAX, rejectionReason, rejectionTrace } from './approval';

describe('approvalTrace', () => {
  it('writes the SAPSEND format in Bogota time (afternoon)', () => {
    const at = new Date('2026-12-10T19:00:05Z'); // 2:00:05 p.m. in Bogota
    const trace = approvalTrace('Approver Two', 'ok: total', at);
    expect(trace).toBe('2026-12-10 2:00:05 p.m. Approver Two: ok: total');
    expect(parseInvoiceApproval(trace)).toEqual({ at: '2026-12-10 14:00', by: 'Approver Two' });
  });

  it('handles morning, midnight and the day change in Bogota', () => {
    expect(approvalTrace('Ana', 'ok', new Date('2026-12-03T14:00:00Z'))).toBe('2026-12-03 9:00:00 a.m. Ana: ok');
    const midnight = approvalTrace('Ana', 'ok', new Date('2026-12-04T05:07:09Z'));
    expect(midnight).toBe('2026-12-04 12:07:09 a.m. Ana: ok');
    expect(parseInvoiceApproval(midnight)?.at).toBe('2026-12-04 00:07');
    expect(approvalTrace('Ana', 'ok', new Date('2026-12-04T02:00:00Z'))).toMatch(/^2026-12-03 9:00:00 p\.m\./);
  });

  it('keeps the person readable for the parser and fills an empty comment', () => {
    const trace = approvalTrace('  Ana: María  ', '  ', new Date('2026-12-03T14:00:00Z'));
    expect(trace).toBe('2026-12-03 9:00:00 a.m. Ana María: Autorizado');
    expect(parseInvoiceApproval(trace)?.by).toBe('Ana María');
  });

  it('is cut to the SAP field size', () => {
    expect(approvalTrace('Ana', 'x'.repeat(400)).length).toBe(INVOICE_TRACE_MAX);
  });
});

describe('rejectionReason', () => {
  it('keeps who, when and why in one text of the field size', () => {
    const at = new Date('2026-12-03T14:00:00Z');
    expect(rejectionTrace('Ana', ' falta\n soporte ', at)).toBe('2026-12-03 9:00:00 a.m. Ana: falta soporte');
  });

  it('keeps the longest reason complete, even with a long name', () => {
    const reason = 'y'.repeat(INVOICE_COMMENT_MAX);
    const trace = rejectionTrace('Long Name '.repeat(10), reason, new Date('2026-12-03T16:10:10Z'));
    expect(trace.length).toBeLessThanOrEqual(INVOICE_TRACE_MAX);
    expect(trace.endsWith(`: ${reason}`)).toBe(true);
    expect(parseInvoiceApproval(trace)?.by).toMatch(/^Long Name/);
    expect(commentError(reason)).toBeNull();
    expect(commentError(`${reason}y`)).toContain('200');
  });

  it('is single line and cut to the field size', () => {
    expect(rejectionReason('  falta\n soporte ')).toBe('falta soporte');
    expect(rejectionReason('y'.repeat(300)).length).toBe(INVOICE_COMMENT_MAX);
  });
});
