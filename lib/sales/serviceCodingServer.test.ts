import { describe, expect, it, vi } from 'vitest';
import { enforceServiceCoding, servicePartnerPath, type ServiceCodingDeps } from './serviceCodingServer';

const kelab = {
  CardCode: '901268377', CardName: 'KELAB', AdditionalID: '06',
  BPAddresses: [{ AddressName: 'COTA', AddressName2: '01', AddressType: 'bo_ShipTo' }],
};

function deps(bp: Record<string, unknown> = kelab, items: { ItemCode: string; ItemName: string }[] = []) {
  const calls: string[] = [];
  const d: ServiceCodingDeps = {
    sapGet: vi.fn(async (_s: unknown, path: string) => {
      calls.push(path);
      return path.startsWith('Items') ? { value: items } : bp;
    }) as unknown as ServiceCodingDeps['sapGet'],
    loadDiscountRules: vi.fn(async () => [{ clientCode: '06', category: '10', percent: 5, validFrom: '2026-01-01', validTo: null, status: 'active' as const }]),
  };
  return { d, calls };
}

const base = {
  sap: {} as never, companyId: 6, cardCode: '901268377', shipToCode: 'COTA', today: '2026-12-17',
  lines: [{ ItemCode: '10903', ItemDescription: 'VERIFICACIÓN DE MANÓMETROS', DiscountPercent: null as number | null }],
  typedDescriptions: ['VERIFICACIÓN DE MANÓMETROS'],
};

describe('enforceServiceCoding', () => {
  it('companies without service codes (OLP, GSS, ...): lines unchanged and no SAP or database call', async () => {
    const { d, calls } = deps();
    for (const conf of [null, { serviceCodingEnabled: false, serviceTypeRule: null, descripcionEditable: true }]) { // english-check-ignore: legacy config field
      const r = await enforceServiceCoding({ ...base, conf }, d);
      expect(r).toEqual({ lines: base.lines, errors: [], applied: false });
    }
    expect(calls).toEqual([]);
    expect(d.loadDiscountRules).not.toHaveBeenCalled();
  });

  it('Meditrack: reads the partner, puts the code and the table discount', async () => {
    const { d, calls } = deps();
    const r = await enforceServiceCoding({ ...base, conf: { serviceCodingEnabled: true, serviceTypeRule: '10=1;*=2', descripcionEditable: true } }, d); // english-check-ignore: legacy config field
    expect(calls).toEqual([servicePartnerPath('901268377')]);
    expect(r.errors).toEqual([]);
    expect(r.lines[0]).toMatchObject({ ItemDescription: '1060110903 VERIFICACIÓN DE MANÓMETROS', DiscountPercent: 5 });
    expect(d.loadDiscountRules).toHaveBeenCalledWith(6, '06');
  });

  it('description not editable: the base text is the SAP item name, not the typed one', async () => {
    const { d } = deps(kelab, [{ ItemCode: '10903', ItemName: 'NOMBRE SAP' }]);
    const r = await enforceServiceCoding({ ...base, typedDescriptions: ['TEXTO DEL USUARIO'], conf: { serviceCodingEnabled: true, serviceTypeRule: null, descripcionEditable: false } }, d); // english-check-ignore: legacy config field
    expect(r.lines[0].ItemDescription).toBe('1060110903 NOMBRE SAP');
  });

  it('client without Additional ID: error and no discount lookup', async () => {
    const { d } = deps({ ...kelab, AdditionalID: null });
    const r = await enforceServiceCoding({ ...base, conf: { serviceCodingEnabled: true, serviceTypeRule: null, descripcionEditable: true } }, d); // english-check-ignore: legacy config field
    expect(r.errors[0].field).toBe('CardCode');
    expect(d.loadDiscountRules).not.toHaveBeenCalled();
  });

  it('escapes the card code in the Service Layer path', () => {
    expect(servicePartnerPath("A'B")).toBe("BusinessPartners('A''B')?$select=CardCode,CardName,AdditionalID,BPAddresses");
  });
});
