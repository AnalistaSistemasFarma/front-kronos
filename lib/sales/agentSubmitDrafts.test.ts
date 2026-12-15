import { describe, expect, it, vi } from 'vitest';
vi.mock('../../dbconfig.js', () => ({ default: {} }));
vi.mock('../prisma', () => ({ prisma: {} }));
vi.mock('./offerFlow', () => ({ startOfferFlow: vi.fn(), createDraftOfferRequest: vi.fn() }));
vi.mock('./flow', () => ({ previewDraftSend: vi.fn() }));
vi.mock('../workflow-sap/executionLog', () => ({ withStep: vi.fn() }));
import {
  AgentSubmitRejection,
  CONFIRMATION_MAX_MINUTES,
  confirmationText,
  describePreview,
  MAX_SUBMIT_PER_CALL,
  parseAgentSubmitBody,
  parseConfirmation,
  sameIdSet,
  submitAgentDrafts,
  type AgentSubmitDeps,
  type AgentSubmitInput,
  type OwnDraftRow,
} from './agentSubmitDrafts';
import type { DraftSendPreview } from './flow';
import type { Evaluacion } from './rules';

const ME = 'u-1';

const rows: OwnDraftRow[] = [
  { id: 23, doc_entry: 1069, quotation_doc_entry: 41, id_request_general: 10240, id_user: ME, status: 'borrador' },
  { id: 24, doc_entry: 1070, quotation_doc_entry: 42, id_request_general: 10241, id_user: ME, status: 'borrador' },
  { id: 25, doc_entry: 1071, quotation_doc_entry: 43, id_request_general: 10242, id_user: 'someone-else', status: 'borrador' },
  { id: 26, doc_entry: 1072, quotation_doc_entry: 44, id_request_general: 10243, id_user: ME, status: 'enviado' },
];

function evaluation(destino: Evaluacion['destino'], over: Partial<Evaluacion> = {}): Evaluacion {
  return {
    destino,
    requierePrecio: destino === 'AP', // english-check-ignore: legacy Evaluacion/Destino contract of lib/sales/rules.ts
    requiereCupo: destino === 'AE', // english-check-ignore: legacy Evaluacion/Destino contract of lib/sales/rules.ts
    lineasConPrecio: destino === 'AP' ? [{ itemCode: 'A1', unitPrice: 900, listPrice: 1000 }] : [], // english-check-ignore: legacy Evaluacion/Destino contract of lib/sales/rules.ts
    cupo: { comprometido: 1_500_000, limite: 1_200_000, excede: destino === 'AE' },
    ...over,
  };
}

function preview(docEntry: number, destino: Evaluacion['destino'], over: Partial<DraftSendPreview> = {}): DraftSendPreview {
  return {
    draft: { DocEntry: docEntry, DocNum: 3000 + docEntry, CardCode: 'C900', CardName: 'CLIENTE', NumAtCard: `OC-${docEntry}`, DocTotal: 42107, DocumentStatus: 'bost_Open', U_SEND_State: 'B' } as never,
    state: 'B',
    evaluation: evaluation(destino),
    validatesPrice: true,
    trmBlock: null,
    shipTo: { code: 'PRINCIPAL', via: 'borrador' },
    ...over,
  };
}

function input(over: Partial<AgentSubmitInput> = {}): AgentSubmitInput {
  return { agentCode: 'atcolp', companyId: 3, conversationId: 102, messageId: 1900, userId: ME, requestIds: [10240, 10241], draftIds: [], dryRun: false, ...over };
}

function deps(opts: { body?: string; turnOk?: boolean; destinos?: Record<number, Evaluacion['destino']>; previews?: Record<number, Partial<DraftSendPreview>>; failFlow?: number[]; sentToday?: number; actual?: Record<number, 'AP' | 'AE' | 'PEDIDO'> } = {}) {
  const started: number[] = [];
  const audits: unknown[] = [];
  const d: AgentSubmitDeps = {
    db: {
      checkTurn: vi.fn(async () =>
        opts.turnOk === false
          ? { ok: false as const, reason: 'el mensaje no prueba que la persona le esté escribiendo a este asistente' }
          : { ok: true as const, email: 'ana@olp.com', name: 'Ana', body: opts.body ?? 'ENVIAR AL FLUJO #10240 #10241' }
      ),
      loadDrafts: vi.fn(async (_c: number, req: number[], dr: number[]) => rows.filter((r) => req.includes(Number(r.id_request_general)) || dr.includes(r.id))),
      sentToday: vi.fn(async () => opts.sentToday ?? 0),
      processOfRequest: vi.fn(async () => 204),
      authorizationAssignees: vi.fn(async (_p: number, label: string) =>
        label.startsWith('Requiere') ? [{ task: 'Autorizar precios', people: [{ name: 'Nicolás Rojas', email: 'nr@x.com' }] }] : [{ task: 'Autorizar extracupo · Dirección comercial', people: [{ name: 'Nicolás Rojas', email: 'nr@x.com' }] }]
      ),
      actualEvaluations: vi.fn(async (ids: number[]) => new Map(ids.map((id) => [id, opts.actual?.[id] ?? null]))),
    },
    salesEndpointForUser: vi.fn(async () => ({ idCompany: 3, companyName: 'OLP', canRead: true, canWrite: true, endpoint: { baseUrl: 'x', username: 'u', password: 'p', companyDB: 'db' } })) as never,
    sapLogin: vi.fn(async () => ({}) as never),
    sapLogout: vi.fn(async () => undefined),
    previewDraftSend: vi.fn(async (_s: unknown, _c: number, docEntry: number) => preview(docEntry, opts.destinos?.[docEntry] ?? 'PEDIDO', opts.previews?.[docEntry])),
    startOfferFlow: vi.fn(async (p: { draft: { DocEntry: number }; existingRequestId?: number | null }) => {
      if (opts.failFlow?.includes(p.draft.DocEntry)) return { ok: false as const, status: 409, error: 'Esta oferta ya está en un flujo.' };
      started.push(p.draft.DocEntry);
      return { ok: true as const, idRequest: Number(p.existingRequestId) };
    }) as never,
    withStep: vi.fn(async (s: unknown, fn: () => Promise<unknown>, describe?: (r: unknown) => unknown) => {
      const r = await fn();
      audits.push({ s, result: describe ? describe(r) : null });
      return r;
    }) as never,
    sleep: vi.fn(async () => undefined),
    actualWaitMs: 2000,
  };
  return { d, started, audits };
}

describe('confirmation format', () => {
  it('builds a sorted, unique reply text', () => {
    expect(confirmationText([10241, 10240, 10241])).toBe('ENVIAR AL FLUJO #10240 #10241');
  });
  it('parses the reply text with tolerant spacing, case, colon and commas', () => {
    expect(parseConfirmation('ENVIAR AL FLUJO #10240 #10241')).toEqual([10240, 10241]);
    expect(parseConfirmation('  enviar al flujo:  #10241,#10240 ')).toEqual([10240, 10241]);
  });
  it('rejects free text, extra words and empty lists', () => {
    expect(parseConfirmation('sí, envíelas')).toBeNull();
    expect(parseConfirmation('ENVIAR AL FLUJO')).toBeNull();
    expect(parseConfirmation('ENVIAR AL FLUJO #10240 y también #9999')).toBeNull();
    expect(parseConfirmation('No enviar')).toBeNull();
  });
  it('compares id sets', () => {
    expect(sameIdSet([1, 2], [2, 1, 1])).toBe(true);
    expect(sameIdSet([1, 2], [1, 3])).toBe(false);
  });
});

describe('parseAgentSubmitBody', () => {
  it('bounds the body', () => {
    expect(parseAgentSubmitBody({ agentCode: 'atcolp', companyId: 3, conversationId: 1, messageId: 2, userId: 'u-1', requestIds: [5, 5, -1] })).toEqual({
      input: { agentCode: 'atcolp', companyId: 3, conversationId: 1, messageId: 2, userId: 'u-1', requestIds: [5], draftIds: [], dryRun: false },
    });
    expect(parseAgentSubmitBody({ agentCode: 'atcolp', companyId: 3, conversationId: 1, messageId: 2, userId: 'u-1' })).toHaveProperty('error');
    const many = Array.from({ length: MAX_SUBMIT_PER_CALL + 1 }, (_, i) => i + 1);
    expect(parseAgentSubmitBody({ agentCode: 'atcolp', companyId: 3, conversationId: 1, messageId: 2, userId: 'u-1', requestIds: many })).toHaveProperty('error');
  });
});

describe('describePreview', () => {
  it('explains price lines, missing list prices and credit', () => {
    const ev = evaluation('AP', { lineasConPrecio: [{ itemCode: 'A1', unitPrice: 900, listPrice: 1000 }, { itemCode: 'A2', unitPrice: 5, listPrice: null }], requiereCupo: true }); // english-check-ignore: legacy Evaluacion/Destino contract of lib/sales/rules.ts
    const text = describePreview({ evaluation: ev, validatesPrice: true });
    expect(text).toMatch(/1 línea\(s\) con precio distinto/);
    expect(text).toMatch(/1 línea\(s\) sin precio de lista/);
    expect(text).toMatch(/extracupo/);
    expect(describePreview({ evaluation: evaluation('AE'), validatesPrice: true })).toMatch(/Excede el cupo/);
  });
});

describe('submitAgentDrafts — dry run', () => {
  it('writes nothing and returns destination, reason, assignees and the confirmation text', async () => {
    const { d, started, audits } = deps({ destinos: { 1069: 'AP', 1070: 'AE' } });
    const r = await submitAgentDrafts(input({ dryRun: true, requestIds: [10240, 10241] }), d);
    expect(started).toEqual([]);
    expect(audits).toEqual([]);
    expect(d.startOfferFlow).not.toHaveBeenCalled();
    expect(d.db.checkTurn).toHaveBeenCalledWith(expect.anything(), 6 * 60);
    expect(r.drafts.map((x) => x.outcome)).toEqual(['price_authorization', 'credit_authorization']);
    expect(r.drafts[0].priceLines).toHaveLength(1);
    expect(r.drafts[0].nextAssignees[0]).toMatchObject({ task: 'Autorizar precios', when: 'always' });
    expect(r.drafts[1].credit).toEqual({ committed: 1_500_000, limit: 1_200_000, exceeds: true });
    expect(r.drafts[1].shipTo).toEqual({ code: 'PRINCIPAL', via: 'borrador' });
    expect(r.confirmation).toBe('ENVIAR AL FLUJO #10240 #10241');
  });

  it('flags a missing exchange rate as blocking and leaves it out of the confirmation', async () => {
    const { d } = deps({ previews: { 1070: { trmBlock: 'No hay TRM del 15/12/2026 en SAP.' } } });
    const r = await submitAgentDrafts(input({ dryRun: true }), d);
    expect(r.drafts[1]).toMatchObject({ outcome: 'blocked', exchangeRate: { ok: false } });
    expect(r.confirmation).toBe('ENVIAR AL FLUJO #10240');
  });
});

describe('submitAgentDrafts — submit', () => {
  it('rejects a spoofed or stale message (not hers, not to this assistant, older than the window)', async () => {
    const { d } = deps({ turnOk: false });
    await expect(submitAgentDrafts(input(), d)).rejects.toMatchObject({ status: 403 });
    expect(d.db.checkTurn).toHaveBeenCalledWith(expect.anything(), CONFIRMATION_MAX_MINUTES);
    expect(d.startOfferFlow).not.toHaveBeenCalled();
  });

  it('rejects a message that is not a confirmation', async () => {
    const { d } = deps({ body: 'sí, mándelas' });
    await expect(submitAgentDrafts(input(), d)).rejects.toBeInstanceOf(AgentSubmitRejection);
    expect(d.startOfferFlow).not.toHaveBeenCalled();
  });

  it('never reuses a confirmation for other requests', async () => {
    const { d } = deps({ body: 'ENVIAR AL FLUJO #10240' });
    await expect(submitAgentDrafts(input({ requestIds: [10240, 10241] }), d)).rejects.toMatchObject({ status: 409 });
    const { d: d2 } = deps({ body: 'ENVIAR AL FLUJO #10240 #10241' });
    await expect(submitAgentDrafts(input({ requestIds: [10240] }), d2)).rejects.toMatchObject({ status: 409 });
    expect(d.startOfferFlow).not.toHaveBeenCalled();
    expect(d2.startOfferFlow).not.toHaveBeenCalled();
  });

  it('rejects without the sales permission', async () => {
    const { d } = deps();
    (d.salesEndpointForUser as ReturnType<typeof vi.fn>).mockResolvedValueOnce(null);
    await expect(submitAgentDrafts(input(), d)).rejects.toMatchObject({ status: 403 });
    expect(d.startOfferFlow).not.toHaveBeenCalled();
  });

  it("never sends another person's draft nor one that is no longer a draft", async () => {
    const { d, started } = deps({ body: 'ENVIAR AL FLUJO #10240 #10242 #10243' });
    const r = await submitAgentDrafts(input({ requestIds: [10240, 10242, 10243] }), d);
    expect(started).toEqual([1069]);
    expect(r.drafts[1]).toMatchObject({ requestId: 10242, result: 'rejected', errors: ['No es un borrador suyo en esta empresa.'] });
    expect(r.drafts[2]).toMatchObject({ requestId: 10243, result: 'rejected' });
    expect(r.drafts[2].errors[0]).toMatch(/enviado/);
  });

  it('sends each draft through startOfferFlow with an audit step, and reports the real stage', async () => {
    const { d, started, audits } = deps({ destinos: { 1069: 'AP', 1070: 'PEDIDO' }, actual: { 10240: 'AP', 10241: 'PEDIDO' } });
    const r = await submitAgentDrafts(input(), d);
    expect(started).toEqual([1069, 1070]);
    expect(d.startOfferFlow).toHaveBeenCalledWith(expect.objectContaining({ companyId: 3, userId: ME, quotationDocEntry: 41, existingRequestId: 10240 }));
    expect(audits).toHaveLength(2);
    expect((audits[0] as { s: { actionKey: string; requestSummary: { messageId: number } } }).s).toMatchObject({ actionKey: 'sales.agent_submit', requestSummary: { messageId: 1900 } });
    expect(r.drafts.map((x) => [x.result, x.outcome, x.actualOutcome, x.matchesSimulation])).toEqual([
      ['sent', 'price_authorization', 'price_authorization', true],
      ['sent', 'direct_order', 'direct_order', true],
    ]);
    expect(r.summary).toMatchObject({ total: 2, sent: 2, rejected: 0 });
  });

  it('continues after a failure and reports the exact reason (partial failure)', async () => {
    const { d, started } = deps({ failFlow: [1069] });
    const r = await submitAgentDrafts(input(), d);
    expect(started).toEqual([1070]);
    expect(r.drafts[0]).toMatchObject({ result: 'rejected', reason: 'Esta oferta ya está en un flujo.' });
    expect(r.drafts[1]).toMatchObject({ result: 'sent' });
  });

  it('does not send a draft blocked by the exchange rate, and audits the refusal', async () => {
    const { d, started, audits } = deps({ previews: { 1069: { trmBlock: 'No hay TRM' } } });
    const r = await submitAgentDrafts(input(), d);
    expect(started).toEqual([1070]);
    expect(r.drafts[0]).toMatchObject({ result: 'rejected', outcome: 'blocked' });
    expect(audits[0]).toMatchObject({ result: { status: 'error' } });
  });

  it('applies the daily cap before sending anything', async () => {
    const { d } = deps({ sentToday: 199 });
    await expect(submitAgentDrafts(input(), d)).rejects.toMatchObject({ status: 429 });
    expect(d.startOfferFlow).not.toHaveBeenCalled();
  });

  it('reports pending when the flow has not evaluated yet', async () => {
    const { d } = deps();
    const r = await submitAgentDrafts(input(), d);
    expect(r.drafts[0]).toMatchObject({ result: 'sent', actualOutcome: 'pending', matchesSimulation: null });
  });
});
