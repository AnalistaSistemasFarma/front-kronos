import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  EMPTY_FILTERS,
  areaMetrics,
  clarificationAlerts,
  filterOverview,
  findDuplicates,
  parseDay,
  type OverviewRow,
  type ProductLine,
} from './analytics';
import { buildForecast, type ForecastData, type Tender } from './forecast';
import { buildClarificationPdf } from './pdf';

function product(overrides: Partial<ProductLine> = {}): ProductLine {
  return {
    itemCode: 'PT1',
    item: 'PT1 - Losartan',
    quantity: 10000,
    presentation: 'Box',
    saleType: 'Privado',
    tender: '',
    labelMarking: 'MM/AAAA',
    cartonMarking: 'MM/AAAA',
    markingText: '',
    minShelfLife: '',
    holder: 'Holder',
    requirements: 'N.A',
    samples: '',
    areaValues: [],
    ...overrides,
  };
}

function row(overrides: Partial<OverviewRow> = {}): OverviewRow {
  return {
    id: 1,
    consecutive: 'ACL-1',
    subject: 'Test',
    company: 'Company',
    companyId: 1,
    po: 'PO-1',
    customer: 'C1 - Customer',
    country: 'Guatemala',
    incoterm: 'FOB',
    deliveryPlace: 'Port',
    poDate: '01/03/2027',
    shipDate: '20/03/2027',
    createdAt: '2027-03-01T12:00:00.000Z',
    requester: 'User',
    status: 'Abierto',
    statusCode: 1,
    open: true,
    currentArea: 'Planeación',
    tasksDone: 0,
    tasksTotal: 1,
    createdByMe: true,
    pendingForMe: false,
    participates: true,
    closedAt: null,
    products: [product()],
    tasks: [
      {
        id: 1,
        area: 'Planeación',
        task: 'Planeación',
        state: 'in_progress',
        assignee: 'Planner',
        mine: false,
        startedAt: '2027-03-01T12:00:00.000Z',
        resolvedAt: null,
      },
    ],
    extraAlerts: [],
    ...overrides,
  };
}

function tender(overrides: Partial<Tender> = {}): Tender {
  return {
    id: 1,
    tenderNumber: 'T-1',
    customer: 'Customer',
    country: 'Guatemala',
    itemCode: 'PT1',
    quantity: 8000,
    month: '2027-03',
    status: 'offered',
    probability: 50,
    linkedRequestId: null,
    notes: '',
    version: 1,
    ...overrides,
  };
}

const data = (tenders: Tender[] = []): Pick<ForecastData, 'molecules' | 'items' | 'tenders'> => ({
  molecules: [],
  items: [],
  tenders,
});

describe('clarification alerts and filters', () => {
  it('parses valid dates and rejects impossible ones', () => {
    expect(parseDay('20/03/2027')).toBe('2027-03-20');
    expect(parseDay('2027-02-30')).toBeNull();
  });

  it('warns when the shipment date is before the purchase order date', () => {
    const early = clarificationAlerts(row({ poDate: '10/03/2027', shipDate: '05/03/2027' }), new Map(), '2027-03-01');
    expect(early.find((x) => x.code === 'schedule')?.message).toContain('anterior a la de la orden de compra');
    expect(clarificationAlerts(row(), new Map(), '2027-03-01').some((x) => x.code === 'schedule')).toBe(false);
  });

  it('detects overdue shipments, duplicates and missing data', () => {
    const a = row({ products: [product({ saleType: 'Licitación' })] });
    const b = row({ id: 2, consecutive: 'ACL-2' });
    const alerts = clarificationAlerts(a, findDuplicates([a, b]), '2027-03-22');
    expect(alerts.map((x) => x.code)).toEqual(expect.arrayContaining(['overdue', 'duplicate', 'missing']));
  });

  it('ignores cancelled orders when detecting duplicates', () => {
    const a = row();
    const b = row({ id: 2, statusCode: 3, open: false });
    expect(findDuplicates([a, b]).size).toBe(0);
  });

  it('filters by product and computes area metrics', () => {
    const rows = [row(), row({ id: 2, country: 'Chile', products: [product({ item: 'PT2 - Other' })] })];
    expect(filterOverview(rows, { ...EMPTY_FILTERS, search: 'losartan', country: 'Guatemala' })).toHaveLength(1);
    expect(areaMetrics(rows, '2027-03-22')[0]).toMatchObject({ active: 2, overdue: 2, longestWait: 21 });
  });
});

describe('export forecast', () => {
  it('combines confirmed orders and weighted tenders', () => {
    const f = buildForecast([row()], data([tender()]));
    expect(f.totals[0]).toMatchObject({ confirmed: 10000, estimated: 4000, expected: 14000, low: 10000, high: 18000 });
  });

  it('does not count a tender twice when its order arrives', () => {
    const orders = [row({ products: [product({ tender: 'T-1' })] })];
    expect(buildForecast(orders, data([tender({ status: 'won' })])).totals[0].expected).toBe(10000);
    expect(buildForecast([row()], data([tender({ linkedRequestId: 1 })])).totals[0].expected).toBe(10000);
  });

  it('excludes lost tenders, cancelled orders and drafts', () => {
    const f = buildForecast(
      [row({ statusCode: 3 }), row({ id: 2, statusCode: 6 })],
      data([tender({ status: 'lost' })])
    );
    expect(f.totals).toHaveLength(0);
  });

  it('converts different items into the same molecule and subtracts stock once', () => {
    const f = buildForecast([row(), row({ id: 2, shipDate: '2027-04-01', products: [product({ itemCode: 'PT2', quantity: 2000 })] })], {
      molecules: [{ id: 1, name: 'Losartan', unit: 'g', inventory: 1000, inProduction: 500 }],
      items: [
        { itemCode: 'PT1', moleculeId: 1, contentPerUnit: 0.5 },
        { itemCode: 'PT2', moleculeId: 1, contentPerUnit: 1 },
      ],
      tenders: [],
    });
    expect(f.months).toHaveLength(2);
    expect(f.totals[0]).toMatchObject({ expected: 7000, shortage: 5500 });
  });

  it('uses historical probability and warns when none exists', () => {
    const missing = buildForecast([], data([tender({ probability: null })]));
    expect(missing.warnings).toHaveLength(1);
    const historical = buildForecast(
      [],
      data([
        tender({ probability: null }),
        tender({ id: 2, tenderNumber: 'T-2', status: 'won', quantity: 100 }),
        tender({ id: 3, tenderNumber: 'T-3', status: 'lost' }),
      ])
    );
    expect(historical.totals[0]).toMatchObject({ confirmed: 100, estimated: 4000 });
  });
});

describe('clarification PDF', () => {
  it('generates a multipage document with unsupported characters', async () => {
    const r = row();
    const bytes = makePdf(r);
    const doc = await PDFDocument.load(await bytes);
    expect(doc.getPageCount()).toBeGreaterThan(1);
  });
});

function makePdf(r: OverviewRow) {
  return buildClarificationPdf({
    row: r,
    fields: [{ area: 'Comercial exterior', label: 'Observaciones', value: 'Texto → prueba 😀' }],
    productColumns: [
      { key: 'articulo', label: 'Artículo' },
      { key: 'cantidad', label: 'Cantidad' },
    ],
    sections: [],
    grid: Array.from({ length: 30 }, () => ({ product: { ['articulo']: 'PT1', cantidad: '10' }, sections: {} })),
    unmatched: [],
    tasks: [],
  });
}
