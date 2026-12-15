import { EventEmitter } from 'events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Service Layer is simulated at the HTTPS level so the real sapPostText runs.
 * Regression: Drafts(n)/Close answers 204 with an EMPTY body; sapPost parsed it as JSON,
 * threw a SyntaxError and the void endpoint answered 500 while SAP had already closed
 * the quotation and the draft (the app never marked the draft as voided).
 */

const h = vi.hoisted(() => ({
  calls: [] as string[],
  responses: {} as Record<string, { status: number; body: string }>,
  queries: [] as string[],
}));

vi.mock('https', () => {
  class Agent {}
  const request = (opts: { path: string; method: string }, cb: (res: EventEmitter & { statusCode: number; headers: Record<string, string> }) => void) => {
    const req = new EventEmitter() as EventEmitter & { write: (b: string) => void; end: () => void };
    req.write = () => undefined;
    req.end = () => {
      const action = opts.path.replace(/^.*\/b1s\/v1\//, '');
      h.calls.push(`${opts.method} ${action}`);
      const r = h.responses[action] ?? { status: 204, body: '' };
      const res = Object.assign(new EventEmitter(), { statusCode: r.status, headers: { 'content-type': 'application/json' } });
      cb(res);
      setImmediate(() => {
        if (r.body) res.emit('data', Buffer.from(r.body, 'utf8'));
        res.emit('end');
      });
    };
    return req;
  };
  return { Agent, request, default: { Agent, request } };
});

import { SapError } from '../sap/serviceLayer';
import { closeOfferDocuments, sapDocumentAction } from './sapDocumentAction';
import { voidOfferDraft } from './draftVoid';

const sap = { baseUrl: 'https://sl.test:50000', sessionId: 's' } as never;
const sapError = (code: number, message: string) => JSON.stringify({ error: { code, message: { lang: 'en-us', value: message } } });

function fakeDb() {
  const request = () => {
    const r = {
      input: () => r,
      query: async (q: string) => {
        h.queries.push(q.replace(/\s+/g, ' ').trim());
        return { recordset: [], rowsAffected: [1] };
      },
    };
    return r;
  };
  return { request } as never;
}

beforeEach(() => {
  h.calls = [];
  h.responses = {};
  h.queries = [];
});

describe('sapDocumentAction', () => {
  it('treats an empty 204 response as success', async () => {
    await expect(sapDocumentAction(sap, 'Drafts', 1068, 'Close')).resolves.toBeUndefined();
    expect(h.calls).toEqual(['POST Drafts(1068)/Close']);
  });

  it('throws SapError on a real SAP error', async () => {
    h.responses['Drafts(1068)/Close'] = { status: 400, body: sapError(-5002, 'Document is already closed') };
    const err = await sapDocumentAction(sap, 'Drafts', 1068, 'Close').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SapError);
    expect((err as SapError).status).toBe(400);
  });

  it('rejects an invalid DocEntry without calling SAP', async () => {
    await expect(sapDocumentAction(sap, 'Drafts', 0, 'Close')).rejects.toThrow(/Invalid DocEntry/);
    expect(h.calls).toEqual([]);
  });
});

describe('closeOfferDocuments', () => {
  it('cancels the quotation and closes the draft, both with empty 204 bodies', async () => {
    await closeOfferDocuments(sap, { draftDocEntry: 1068, quotationDocEntry: 40 });
    expect(h.calls).toEqual(['POST Quotations(40)/Cancel', 'POST Drafts(1068)/Close']);
  });

  it('ignores a SAP error on the quotation cancel but still closes the draft', async () => {
    h.responses['Quotations(40)/Cancel'] = { status: 400, body: sapError(-1029, 'Document already closed') };
    await closeOfferDocuments(sap, { draftDocEntry: 1068, quotationDocEntry: 40 });
    expect(h.calls).toEqual(['POST Quotations(40)/Cancel', 'POST Drafts(1068)/Close']);
  });
});

describe('voidOfferDraft', () => {
  const row = { id: 22, quotation_doc_entry: 40, id_request_general: 10239 };

  it('SAP answers 204: marks the draft as voided and closes the request', async () => {
    await voidOfferDraft(fakeDb(), sap, { row, draftDocEntry: 1068, reason: 'test' });
    expect(h.calls).toEqual(['POST Quotations(40)/Cancel', 'POST Drafts(1068)/Close']);
    expect(h.queries[0]).toContain("UPDATE dbo.sales_offer_draft SET status = N'anulado'");
    expect(h.queries[1]).toContain('UPDATE requests_general SET status_req = 3');
    expect(h.queries[1]).toContain('UPDATE task_request_general SET id_status = 3');
  });

  it('SAP fails to close the draft: throws SapError and writes nothing to the database', async () => {
    h.responses['Drafts(1068)/Close'] = { status: 400, body: sapError(-311, 'Record locked by another transaction') };
    await expect(voidOfferDraft(fakeDb(), sap, { row, draftDocEntry: 1068, reason: '' })).rejects.toBeInstanceOf(SapError);
    expect(h.queries).toEqual([]);
  });

  it('draft already closed in SAP: skips SAP and finishes the void in the database', async () => {
    await voidOfferDraft(fakeDb(), sap, { row, draftDocEntry: 1068, reason: '', sapAlreadyClosed: true });
    expect(h.calls).toEqual([]);
    expect(h.queries).toHaveLength(2);
  });

  it('draft without a request only updates sales_offer_draft', async () => {
    await voidOfferDraft(fakeDb(), sap, { row: { ...row, id_request_general: null }, draftDocEntry: 1068, reason: '' });
    expect(h.queries).toHaveLength(1);
  });
});
