import { describe, expect, it, vi } from 'vitest';
vi.mock('../../dbconfig.js', () => ({ default: {} }));
vi.mock('../prisma', () => ({ prisma: {} }));
vi.mock('./offerFlow', () => ({ createDraftOfferRequest: vi.fn() }));
vi.mock('./linesValidate', () => ({ validateLines: vi.fn() }));
import { SapError } from '../sap/serviceLayer';
import {
  AgentOfferRejection,
  createAgentDraftOffer,
  duplicateSubjectPattern,
  likeLiteral,
  lineTotal,
  parseAgentOfferBody,
  salesAgentSecret,
  resolveShipTo,
  toImportLines,
  type AgentOfferDeps,
  type AgentOfferInput,
} from './agentDraftOffer';

const conf = {
  idCompany: 3, activo: true, validaPrecio: true, processOferta: 415, processDirecta: 371, descripcionEditable: true, // english-check-ignore: legacy SalesCompanyConfig/OfferOptions field
  priceListDefault: 32, exigeOc: true, defaultWarehouse: null, allowLineDiscount: false, serviceCodingEnabled: false, serviceTypeRule: null,
};

const bp = {
  CardCode: 'C900', CardName: 'CLIENTE PRUEBA', CardType: 'cCustomer', Valid: 'tYES', Frozen: 'tNO', ShipToDefault: 'PRINCIPAL', BilltoDefault: 'FACT',
  BPAddresses: [
    { AddressName: 'PRINCIPAL', AddressType: 'bo_ShipTo' },
    { AddressName: 'BODEGA 2', AddressType: 'bo_ShipTo' },
    { AddressName: 'FACT', AddressType: 'bo_BillTo' },
  ],
};

function input(over: Partial<AgentOfferInput> = {}): AgentOfferInput {
  return {
    agentCode: 'atcolp', companyId: 3, conversationId: 10, messageId: 20, userId: 'u-1',
    header: { CardCode: 'C900', DocDueDate: '2026-12-20', NumAtCard: 'OC-77' },
    lines: [{ ItemCode: 'A1', Quantity: 2, UnitPrice: 1000 }],
    ...over,
  };
}

function deps(over: Partial<AgentOfferDeps> = {}, db: Partial<AgentOfferDeps['db']> = {}) {
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  const saved: unknown[] = [];
  const d: AgentOfferDeps = {
    db: {
      checkPerson: vi.fn(async () => ({ ok: true as const, email: 'ana@olp.com', name: 'Ana' })),
      findDuplicate: vi.fn(async () => null),
      saveDraft: vi.fn(async (r) => { saved.push(r); }),
      ...db,
    },
    salesEndpointForUser: vi.fn(async () => ({ idCompany: 3, companyName: 'OLP', canRead: true, canWrite: true, endpoint: { baseUrl: 'x', username: 'u', password: 'p', companyDB: 'db' } })),
    salesCompanyConfig: vi.fn(async () => conf),
    sapLogin: vi.fn(async () => ({}) as never),
    sapLogout: vi.fn(async () => undefined),
    sapGet: vi.fn(async () => bp) as unknown as AgentOfferDeps['sapGet'],
    sapPost: vi.fn(async (_s: unknown, path: string, body: Record<string, unknown>) => {
      posts.push({ path, body });
      return path === 'Quotations' ? { DocEntry: 500, DocumentLines: [{ LineNum: 0 }] } : { DocEntry: 900, DocTotal: 2000, CardCode: 'C900', CardName: 'CLIENTE PRUEBA' };
    }) as unknown as AgentOfferDeps['sapPost'],
    validateLines: vi.fn(async () => ({
      lines: [{ row: 1, ItemCode: 'A1', ItemDescription: 'ART 1', Quantity: 2, ListPrice: 1000, UnitPrice: 1000, WarehouseCode: '01' }],
      errors: [], pending: [],
    })),
    createDraftOfferRequest: vi.fn(async () => 7001),
    today: () => '2026-12-14',
    now: () => new Date('2026-12-14T17:00:00Z'),
    ...over,
  };
  return { d, posts, saved };
}

describe('pure helpers', () => {
  it('resolves the delivery point like the form', () => {
    const rows = [
      { AddressName: 'PRINCIPAL', isDefault: true, BilltoDefault: 'FACT' },
      { AddressName: 'BODEGA 2', isDefault: false, BilltoDefault: 'FACT' },
    ];
    expect(resolveShipTo(rows)).toEqual({ shipTo: 'PRINCIPAL', payTo: 'FACT' });
    expect(resolveShipTo(rows, 'BODEGA 2')).toEqual({ shipTo: 'BODEGA 2', payTo: 'FACT' });
    expect(resolveShipTo(rows, 'NOPE').error).toMatch(/no existe/);
    expect(resolveShipTo([{ AddressName: 'X', isDefault: false, BilltoDefault: '' }, { AddressName: 'Y', isDefault: false, BilltoDefault: '' }]).error).toMatch(/varios/);
    expect(resolveShipTo([])).toEqual({ shipTo: null, payTo: null });
  });

  it('matches the subject written by offerSubject and escapes LIKE wildcards', () => {
    expect(duplicateSubjectPattern('C900', ' Oc No. 1  Cambulos ')).toBe('OV - % - C900 - OC Oc No. 1 Cambulos');
    expect(likeLiteral('50%_[a]')).toBe('50[%][_][[]a]');
  });

  it('maps input lines to the Excel import shape', () => {
    expect(toImportLines([{ ItemCode: ' A1 ', Quantity: 3 }])).toEqual([
      { row: 1, ItemCode: 'A1', Quantity: 3, UnitPrice: null, WarehouseCode: '', ItemDescription: '' },
    ]);
  });

  it('totals lines net of discount', () => {
    expect(lineTotal([{ ItemCode: 'A', Quantity: 2, UnitPrice: 100, DiscountPercent: 10 }])).toBe(180);
  });
});

describe('createAgentDraftOffer', () => {
  it('creates quotation + draft in SAP, the open request and the draft row, owned by the person', async () => {
    const { d, posts, saved } = deps();
    const r = await createAgentDraftOffer(input(), d);
    expect(r).toMatchObject({ idRequest: 7001, docEntry: 900, quotationDocEntry: 500, shipToCode: 'PRINCIPAL', lines: 1 });
    expect(posts.map((p) => p.path)).toEqual(['Quotations', 'Drafts']);
    expect(posts[0].body).toMatchObject({ CardCode: 'C900', U_SEND_State: 'ER', ShipToCode: 'PRINCIPAL', PayToCode: 'FACT', NumAtCard: 'OC-77' });
    expect(posts[1].body).toMatchObject({ DocObjectCode: 'oOrders', U_SEND_State: 'B' });
    expect(String(posts[0].body.U_SEND_TraCreatedBy)).toMatch(/Ana .*asistente atcolp/);
    expect((posts[0].body.DocumentLines as Record<string, unknown>[])[0]).toMatchObject({ U_SEND_PriceLP: 1000, WarehouseCode: '01' });
    expect(d.createDraftOfferRequest).toHaveBeenCalledWith(3, 'u-1', expect.objectContaining({ DocEntry: 900, NumAtCard: 'OC-77' }));
    expect(saved).toEqual([{ companyId: 3, docEntry: 900, quotationDocEntry: 500, userId: 'u-1', idRequest: 7001 }]);
    expect(d.sapLogout).toHaveBeenCalled();
  });

  it('validate-only runs every check and writes nothing', async () => {
    const { d, posts, saved } = deps();
    const r = await createAgentDraftOffer(input({ validateOnly: true }), d);
    expect(r).toMatchObject({ validateOnly: true, cardName: 'CLIENTE PRUEBA', total: 2000 });
    expect(posts).toEqual([]);
    expect(saved).toEqual([]);
    expect(d.createDraftOfferRequest).not.toHaveBeenCalled();
  });

  it('rejects when the message does not prove who asks', async () => {
    const { d, posts } = deps({}, { checkPerson: vi.fn(async () => ({ ok: false as const, reason: 'x' })) });
    await expect(createAgentDraftOffer(input(), d)).rejects.toMatchObject({ status: 403 });
    expect(d.sapLogin).not.toHaveBeenCalled();
    expect(posts).toEqual([]);
  });

  it('rejects without «Ventas · Gestionar ofertas»', async () => {
    const { d } = deps({ salesEndpointForUser: vi.fn(async () => null) });
    await expect(createAgentDraftOffer(input(), d)).rejects.toMatchObject({ status: 403 });
    expect(d.sapLogin).not.toHaveBeenCalled();
  });

  it('rejects a duplicate customer reference before touching SAP', async () => {
    const { d } = deps({}, { findDuplicate: vi.fn(async () => 3902) });
    await expect(createAgentDraftOffer(input(), d)).rejects.toThrow(/#3902/);
    expect(d.sapLogin).not.toHaveBeenCalled();
  });

  it('requires the customer reference (OLP) and a future due date', async () => {
    const { d, posts } = deps();
    await expect(createAgentDraftOffer(input({ header: { CardCode: 'C900', DocDueDate: '2026-12-01' } }), d)).rejects.toBeInstanceOf(AgentOfferRejection);
    expect(posts).toEqual([]);
  });

  it('does not write when a line fails the SAP validation', async () => {
    const { d, posts } = deps({ validateLines: vi.fn(async () => ({ lines: [], errors: [{ row: 1, error: 'A1: el artículo no existe en SAP.' }], pending: [] })) });
    await expect(createAgentDraftOffer(input(), d)).rejects.toMatchObject({ status: 422, errors: [{ field: 'DocumentLines[0]', error: expect.stringMatching(/no existe/) }] });
    expect(posts).toEqual([]);
  });

  it('rejects a non-customer or unknown business partner', async () => {
    const supplier = deps({ sapGet: vi.fn(async () => ({ ...bp, CardType: 'cSupplier' })) as unknown as AgentOfferDeps['sapGet'] });
    await expect(createAgentDraftOffer(input(), supplier.d)).rejects.toThrow(/no es un cliente/);
    const missing = deps({ sapGet: vi.fn(async () => { throw new SapError('not found', 404); }) as unknown as AgentOfferDeps['sapGet'] });
    await expect(createAgentDraftOffer(input(), missing.d)).rejects.toThrow(/no existe en SAP/);
  });

  it('service codes (company flag on): the code goes to SAP; a coding error writes nothing', async () => {
    const coded = { ...conf, serviceCodingEnabled: true, serviceTypeRule: '10=1;*=2' };
    const ok = deps({
      salesCompanyConfig: vi.fn(async () => coded),
      enforceServiceCoding: vi.fn(async (p: { lines: Record<string, unknown>[] }) => ({ lines: p.lines.map((l) => ({ ...l, ItemDescription: `1060110903 ${l.ItemDescription}`, DiscountPercent: 5 })), errors: [], applied: true })) as never,
    });
    await createAgentDraftOffer(input(), ok.d);
    const q = ok.posts.find((x) => x.path === 'Quotations')!.body as { DocumentLines: Record<string, unknown>[] };
    expect(q.DocumentLines[0]).toMatchObject({ ItemDescription: '1060110903 ART 1', DiscountPercent: 5 });

    const bad = deps({
      salesCompanyConfig: vi.fn(async () => coded),
      enforceServiceCoding: vi.fn(async (p: { lines: Record<string, unknown>[] }) => ({ lines: p.lines, errors: [{ field: 'CardCode', error: 'Cliente sin código de servicio' }], applied: true })) as never,
    });
    await expect(createAgentDraftOffer(input(), bad.d)).rejects.toThrow('Cliente sin código de servicio');
    expect(bad.posts).toEqual([]);
  });

  it('companies without service codes never call the service coding step', async () => {
    const spy = vi.fn();
    const { d } = deps({ enforceServiceCoding: spy as never });
    await createAgentDraftOffer(input(), d);
    expect(spy).not.toHaveBeenCalled();
  });

  it('rejects empty and oversized offers', async () => {
    const { d } = deps();
    await expect(createAgentDraftOffer(input({ lines: [] }), d)).rejects.toThrow(/no tiene líneas/);
    const many = Array.from({ length: 201 }, () => ({ ItemCode: 'A1', Quantity: 1 }));
    await expect(createAgentDraftOffer(input({ lines: many }), d)).rejects.toThrow(/Máximo 200/);
  });
});

describe('agent-draft route helpers', () => {
  it('needs a strong secret', () => {
    expect(salesAgentSecret({} as NodeJS.ProcessEnv)).toBeNull();
    expect(salesAgentSecret({ SALES_AGENT_OFFER_SECRET: 'short' } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(salesAgentSecret({ SALES_AGENT_OFFER_SECRET: 'x'.repeat(40) } as unknown as NodeJS.ProcessEnv)).toBe('x'.repeat(40));
  });

  it('parses and bounds the body', () => {
    const ok = parseAgentOfferBody({ companyId: 3, conversationId: 1, messageId: 2, userId: 'abc-1', agentCode: 'ATCOLP', header: {}, lines: [], validateOnly: true });
    expect(ok).toMatchObject({ input: { agentCode: 'atcolp', validateOnly: true } });
    expect(parseAgentOfferBody({ companyId: 3, conversationId: 1, messageId: 2, userId: "x'; DROP", agentCode: 'a' })).toHaveProperty('error');
    expect(parseAgentOfferBody({ companyId: 0 })).toHaveProperty('error');
  });
});
