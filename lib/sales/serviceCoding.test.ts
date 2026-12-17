import { describe, expect, it } from 'vitest';
import {
  applyServiceCoding, buildServiceCode, clientSites, DEFAULT_TYPE_RULE, MSG_CLIENT_WITHOUT_CODE, MSG_CLIENT_WITHOUT_SITES, MSG_SITE_WITHOUT_CODE,
  offerFormLayout, parseTypeRule, pickDiscount, serviceParts, serviceType, stripServiceCode, validateDiscountRule, withServiceCode, type DiscountRule,
} from './serviceCoding';

const rule = parseTypeRule(DEFAULT_TYPE_RULE);

/** Business partner like the SAP test copy: Kelab (AddID 06) with one coded site (COTA = 01). */
const kelab = {
  CardCode: '901268377', CardName: 'KELAB ANALITICA SAS', AdditionalID: '06',
  BPAddresses: [
    { AddressName: 'COTA', AddressName2: '01', AddressType: 'bo_ShipTo', Street: 'KM 3 5 VIA BTA SIBERIA', City: 'COTA' },
    { AddressName: 'FACTURACION', AddressName2: null, AddressType: 'bo_BillTo' },
  ],
};

/** Discount table sent by the customer on 2026-12-04 (subset). */
const table: DiscountRule[] = [
  { clientCode: '01', category: '10', percent: 15, validFrom: '2026-01-01', validTo: null },
  { clientCode: '02', category: null, percent: 10, validFrom: '2026-01-01', validTo: null },
  { clientCode: '05', category: '07', percent: 8, validFrom: '2026-01-01', validTo: null },
  { clientCode: '05', category: '02', percent: 15, validFrom: '2026-01-01', validTo: null },
];

describe('code parts', () => {
  it('reads the type rule (category 10 = calibration 1, others = qualification 2)', () => {
    expect(serviceType('10', rule)).toBe('1');
    expect(serviceType('07', rule)).toBe('2');
    expect(parseTypeRule('10=1').fallback).toBeNull();
    expect(serviceType('07', parseTypeRule('10=1'))).toBeNull();
    expect(parseTypeRule('bad;*=x;10=12').byCategory).toEqual({});
  });

  it('splits a 5-digit service item code', () => {
    expect(serviceParts('10903')).toEqual({ category: '10', service: '903' });
    expect(serviceParts('SERV001')).toBeNull();
    expect(serviceParts('1090')).toBeNull();
  });

  it('builds the 10-digit code: type + client + site + category + service', () => {
    expect(buildServiceCode({ type: '1', clientCode: '06', siteCode: '01', itemCode: '10903' })).toBe('1060110903');
    expect(buildServiceCode({ type: '2', clientCode: '01', siteCode: '01', itemCode: '07606' })).toBe('2010107606');
    expect(() => buildServiceCode({ type: '1', clientCode: '6', siteCode: '01', itemCode: '10903' })).toThrow();
  });

  it('puts the code in front of the description once', () => {
    const d = withServiceCode('1060110903', 'VERIFICACIÓN DE MANÓMETROS');
    expect(d).toBe('1060110903 VERIFICACIÓN DE MANÓMETROS');
    expect(withServiceCode('1060210903', d)).toBe('1060210903 VERIFICACIÓN DE MANÓMETROS');
    expect(stripServiceCode('1060110903')).toBe('');
    expect(stripServiceCode('10903 ITEM')).toBe('10903 ITEM');
  });
});

describe('client and sites', () => {
  it('lists only ship-to addresses with a 2-digit site code', () => {
    const cs = clientSites(kelab);
    expect(cs.clientCode).toBe('06');
    expect(cs.sites).toEqual([{ shipToCode: 'COTA', siteCode: '01', street: 'KM 3 5 VIA BTA SIBERIA', city: 'COTA' }]);
    expect(cs.duplicates).toEqual([]);
  });

  it('detects duplicate and invalid site codes', () => {
    const cs = clientSites({
      AdditionalID: '05',
      BPAddresses: [
        { AddressName: 'A', AddressName2: '01', AddressType: 'bo_ShipTo' },
        { AddressName: 'B', AddressName2: '01', AddressType: 'bo_ShipTo' },
        { AddressName: 'C', AddressName2: '1', AddressType: 'bo_ShipTo' },
        { AddressName: 'D', AddressName2: '', AddressType: 'bo_ShipTo' },
      ],
    });
    expect(cs.duplicates).toEqual(['01']);
    expect(cs.invalid).toEqual([{ shipToCode: 'C', value: '1' }]);
    expect(cs.sites.map((x) => x.shipToCode)).toEqual(['A', 'B']);
  });

  it('treats a missing or malformed Additional ID as no client code', () => {
    expect(clientSites({ AdditionalID: null }).clientCode).toBeNull();
    expect(clientSites({ AdditionalID: '6' }).clientCode).toBeNull();
    expect(clientSites({ AdditionalID: ' 06 ' }).clientCode).toBe('06');
  });
});

describe('discounts', () => {
  it('applies the table by client and category', () => {
    expect(pickDiscount(table, '01', '10', '2026-12-17')).toBe(15);
    expect(pickDiscount(table, '01', '07', '2026-12-17')).toBe(0);
    expect(pickDiscount(table, '02', '04', '2026-12-17')).toBe(10);
    expect(pickDiscount(table, '05', '02', '2026-12-17')).toBe(15);
    expect(pickDiscount(table, '05', '03', '2026-12-17')).toBe(0);
    expect(pickDiscount(table, '06', '10', '2026-12-17')).toBe(0);
  });

  it('prefers the category rule over the all-categories rule and respects dates and status', () => {
    const rules: DiscountRule[] = [
      { clientCode: '02', category: null, percent: 10, validFrom: '2026-01-01', validTo: null },
      { clientCode: '02', category: '10', percent: 12, validFrom: '2026-01-01', validTo: '2026-06-30' },
      { clientCode: '02', category: '10', percent: 20, validFrom: '2026-01-01', validTo: null, status: 'pending' },
    ];
    expect(pickDiscount(rules, '02', '10', '2026-03-01')).toBe(12);
    expect(pickDiscount(rules, '02', '10', '2026-12-17')).toBe(10);
  });

  it('validates a rule', () => {
    expect(validateDiscountRule({ clientCode: '02', category: null, percent: 10, validFrom: '2026-01-01', validTo: null, approvedBy: 'Rep. legal' })).toEqual([]);
    const e = validateDiscountRule({ clientCode: '2', category: '7', percent: 0, validFrom: '2026-02-01', validTo: '2026-01-01', approvedBy: ' ' });
    expect(e.map((x) => x.field).sort()).toEqual(['approvedBy', 'category', 'clientCode', 'percent', 'validTo']);
  });
});

describe('applyServiceCoding', () => {
  const line = { ItemCode: '10903', ItemDescription: 'VERIFICACIÓN DE MANÓMETROS', DiscountPercent: 50 };

  it('Kelab site 01: code 1060110903 in the description and no discount (Kelab has none)', () => {
    const r = applyServiceCoding({ bp: kelab, shipToCode: 'COTA', lines: [line], descriptions: [line.ItemDescription], typeRule: rule, discounts: table, today: '2026-12-17' });
    expect(r.errors).toEqual([]);
    expect(r.lines[0].ItemDescription).toBe('1060110903 VERIFICACIÓN DE MANÓMETROS');
    expect(r.lines[0].DiscountPercent).toBeNull();
    expect(r.clientCode).toBe('06');
    expect(r.siteCode).toBe('01');
  });

  it('applies the table discount and ignores the typed one', () => {
    const bp = { AdditionalID: '01', BPAddresses: [{ AddressName: 'P1', AddressName2: '02', AddressType: 'bo_ShipTo' }] };
    const r = applyServiceCoding({ bp, shipToCode: 'P1', lines: [line], descriptions: ['X'], typeRule: rule, discounts: table, today: '2026-12-17' });
    expect(r.lines[0]).toMatchObject({ ItemDescription: '1010210903 X', DiscountPercent: 15 });
  });

  it('blocks a client without code, a site without code and duplicate sites', () => {
    const noCode = applyServiceCoding({ bp: { ...kelab, AdditionalID: '' }, shipToCode: 'COTA', lines: [line], descriptions: [''], typeRule: rule, discounts: [], today: '2026-12-17' });
    expect(noCode.errors.map((e) => e.error)).toContain(MSG_CLIENT_WITHOUT_CODE);
    expect(noCode.lines[0].ItemDescription).toBe(line.ItemDescription);

    const wrongSite = applyServiceCoding({ bp: kelab, shipToCode: 'FACTURACION', lines: [line], descriptions: [''], typeRule: rule, discounts: [], today: '2026-12-17' });
    expect(wrongSite.errors.map((e) => e.error)).toContain(MSG_SITE_WITHOUT_CODE);

    const noSites = applyServiceCoding({ bp: { AdditionalID: '03', BPAddresses: [] }, shipToCode: '', lines: [line], descriptions: [''], typeRule: rule, discounts: [], today: '2026-12-17' });
    expect(noSites.errors.map((e) => e.error)).toContain(MSG_CLIENT_WITHOUT_SITES);

    const dup = applyServiceCoding({
      bp: { AdditionalID: '02', BPAddresses: [{ AddressName: 'A', AddressName2: '03', AddressType: 'bo_ShipTo' }, { AddressName: 'B', AddressName2: '03', AddressType: 'bo_ShipTo' }] },
      shipToCode: 'A', lines: [line], descriptions: [''], typeRule: rule, discounts: [], today: '2026-12-17',
    });
    expect(dup.errors.some((e) => e.error.includes('mismo código'))).toBe(true);
  });

  it('blocks items that are not coded services', () => {
    const r = applyServiceCoding({ bp: kelab, shipToCode: 'COTA', lines: [{ ItemCode: 'SERV001' }], descriptions: [''], typeRule: rule, discounts: [], today: '2026-12-17' });
    expect(r.errors[0].field).toBe('DocumentLines[0].ItemCode');
  });
});

describe('offer form layout per company', () => {
  // Options as /api/sales/access returns them for each company in PRUEBAS.
  const olp = { pedidoDirecto: false, descripcionEditable: true, exigeOc: true, allowLineDiscount: false, serviceCoding: false }; // english-check-ignore: legacy company options field
  const gss = { pedidoDirecto: false, descripcionEditable: false, exigeOc: true, allowLineDiscount: false, serviceCoding: false }; // english-check-ignore: legacy company options field
  const meditrack = { pedidoDirecto: true, descripcionEditable: true, exigeOc: true, allowLineDiscount: true, serviceCoding: true }; // english-check-ignore: legacy company options field

  it('OLP and GSS: no site field, no service code, no discount column (as before)', () => {
    for (const o of [olp, gss, null, undefined]) {
      expect(offerFormLayout(o)).toEqual({ showSiteSelect: false, showServiceCode: false, discountMode: 'none' });
    }
  });

  it('Meditrack: site, code and automatic discount (the free discount is no longer typed)', () => {
    expect(offerFormLayout(meditrack)).toEqual({ showSiteSelect: true, showServiceCode: true, discountMode: 'automatic' });
  });

  it('a company with only the free discount keeps the typed column', () => {
    expect(offerFormLayout({ allowLineDiscount: true }).discountMode).toBe('manual');
  });
});
