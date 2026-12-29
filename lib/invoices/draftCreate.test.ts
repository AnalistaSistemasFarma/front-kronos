import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const h = vi.hoisted(() => ({ sapPost: vi.fn(), sapGet: vi.fn(), sapDelete: vi.fn(), find: vi.fn(), record: vi.fn() }));
vi.mock('../sap/serviceLayer', async (original) => ({
  ...(await original<typeof import('../sap/serviceLayer')>()),
  sapPost: h.sapPost,
  sapGet: h.sapGet,
  sapDelete: h.sapDelete,
}));
vi.mock('./creationGuards', () => ({ findDuplicateInvoice: h.find }));
vi.mock('./drafts', () => ({ recordInvoiceDraft: h.record }));

import { SapError, type SapSession } from '../sap/serviceLayer';
import { createInvoiceDraft, invoiceSapError, recordCreatorOrUndo } from './draftCreate';

const sap = { companyDB: 'TEST' } as SapSession;
const payload = { CardCode: 'P1', NumAtCard: 'FE-1', AttachmentEntry: 5 };
const sapError = (code: number, value: string) => new SapError(value, 400, JSON.stringify({ error: { code, message: { value } } }));
const locked = () => sapError(-311, 'Record locked by another transaction');
const noWait = async () => undefined;

beforeEach(() => {
  Object.values(h).forEach((f) => f.mockReset());
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('createInvoiceDraft', () => {
  it('retries a record lock', async () => {
    h.sapPost.mockRejectedValueOnce(locked()).mockResolvedValueOnce({ DocEntry: 7 });
    h.find.mockResolvedValue(null);
    expect(await createInvoiceDraft(sap, payload, noWait)).toEqual({ DocEntry: 7 });
    expect(h.sapPost).toHaveBeenCalledTimes(2);
  });

  it('does not create the invoice twice when SAP created it and answered with a record lock', async () => {
    h.sapPost.mockRejectedValueOnce(locked());
    h.find.mockResolvedValue({ kind: 'draft', number: 8, state: '' });
    h.sapGet.mockResolvedValue({ DocEntry: 8, DocTotal: 100 });
    expect(await createInvoiceDraft(sap, payload, noWait)).toEqual({ DocEntry: 8, DocTotal: 100 });
    expect(h.sapPost).toHaveBeenCalledTimes(1);
  });

  it('goes without a refused attachment and does not hide any other error', async () => {
    h.sapPost.mockRejectedValueOnce(sapError(-1, 'Invalid attachment entry [ODRF.AtcEntry]')).mockResolvedValueOnce({ DocEntry: 9 });
    await createInvoiceDraft(sap, payload, noWait);
    expect(h.sapPost.mock.calls[1][2].AttachmentEntry).toBeUndefined();
    const other = sapError(-5002, 'Date deviates from permissible range');
    h.sapPost.mockReset().mockRejectedValueOnce(other);
    await expect(createInvoiceDraft(sap, payload, noWait)).rejects.toBe(other);
  });
});

describe('recordCreatorOrUndo', () => {
  const department = { source: 'synerlink', id: 1 } as const;

  it('removes the draft when its creator cannot be stored', async () => {
    h.record.mockRejectedValueOnce(new Error('db'));
    await expect(recordCreatorOrUndo(sap, 1, 10, 'u1', department)).rejects.toThrow('No se creó nada');
    expect(h.sapDelete).toHaveBeenCalledWith(sap, 'Drafts(10)');
  });

  it('says which draft stays in SAP when it cannot be removed either', async () => {
    h.record.mockRejectedValueOnce(new Error('db'));
    h.sapDelete.mockRejectedValueOnce(new Error('sap'));
    await expect(recordCreatorOrUndo(sap, 1, 10, 'u1', department)).rejects.toThrow('borrador 10');
  });

  it('leaves the draft alone when the creator is stored', async () => {
    h.record.mockResolvedValueOnce(undefined);
    await recordCreatorOrUndo(sap, 1, 10, 'u1', department);
    expect(h.sapDelete).not.toHaveBeenCalled();
  });
});

describe('invoiceSapError', () => {
  it('explains the known errors and keeps the others', () => {
    expect(invoiceSapError(sapError(-1, 'Update the exchange rate'))).toContain('TRM');
    expect(invoiceSapError(locked())).toContain('Espera un minuto');
    expect(invoiceSapError(sapError(-1, 'Something else'))).toBe('Something else');
  });
});
