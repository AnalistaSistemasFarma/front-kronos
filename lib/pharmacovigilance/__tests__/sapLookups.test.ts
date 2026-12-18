import { describe, expect, it } from 'vitest';
import {
  batchSearchPath,
  caseVariants,
  cleanItemCode,
  cleanQuery,
  institutionAnswer,
  institutionSearchPath,
  itemSearchPath,
  itemUdfsFor,
  mapBatches,
  mapInstitutions,
  mapItems,
  matchOption,
  proxyClientIp,
} from '../sapLookups';

describe('pharmacovigilance SAP lookups', () => {
  it('needs 3 characters and strips anything that could break the OData URL', () => {
    expect(cleanQuery('ac')).toBeNull();
    expect(cleanQuery("  acet'&$top=999#  ")).toBe('acet top 999');
    expect(cleanQuery('x'.repeat(200))?.length).toBe(60);
    expect(cleanItemCode('MED-001')).toBe('MED-001');
    expect(cleanItemCode("A' or 1 eq 1")).toBeNull();
  });

  it('searches every case variant because SAP filters are case-sensitive', () => {
    expect(caseVariants('acetaminofén jarabe')).toEqual(['acetaminofén jarabe', 'ACETAMINOFÉN JARABE', 'Acetaminofén Jarabe']);
    const path = itemSearchPath('cefa', itemUdfsFor('ONELATAMPHARMA'));
    expect(path).toContain("contains(ItemName,'CEFA')");
    expect(path).toContain('U_IT_Registro_Sanitario');
    expect(path).toContain("Frozen eq 'tNO'");
    expect(path).toContain('$top=10');
    expect(path).not.toMatch(/Price|OnStock|Balance/);
  });

  it('only exposes name and city of institutions (never tax id or phone)', () => {
    const path = institutionSearchPath('clinica');
    expect(path).toContain('$select=CardName,City&');
    expect(path).not.toMatch(/FederalTaxID|Phone|CardCode/);
    expect(path).toContain("CardType eq 'cCustomer'");
    const rows = mapInstitutions({ value: [{ CardCode: 'C1', CardName: 'CLINICA X', FederalTaxID: '900', City: 'Cali', Phone1: '123' }] });
    expect(rows).toEqual([{ name: 'CLINICA X', city: 'Cali' }]);
    expect(institutionAnswer(rows[0])).toBe('CLINICA X · Cali');
  });

  it('takes the rate-limit IP from the proxy entry, not from what the caller sends', () => {
    expect(proxyClientIp('1.1.1.1, 10.0.0.5:54321')).toBe('10.0.0.5');
    expect(proxyClientIp('10.0.0.5:54321')).toBe('10.0.0.5');
    expect(proxyClientIp('[2001:db8::1]:443')).toBe('2001:db8::1');
    expect(proxyClientIp('')).toBeNull();
    expect(proxyClientIp(null)).toBeNull();
  });

  it('maps products with their regulatory data and unique lots', () => {
    const udfs = itemUdfsFor('ONELATAMPHARMA');
    const items = mapItems(
      { value: [{ ItemCode: 'A1', ItemName: 'CEFTRIAXONA', U_IT_Registro_Sanitario: 'INVIMA 1', U_IT_Concentracion: '1 g', U_IT_Via_Adm: 'INTRAVENOSA' }] }, // english-check-ignore: SAP user-defined field names
      udfs
    );
    expect(items[0]).toMatchObject({ code: 'A1', sanitaryRegistration: 'INVIMA 1', strength: '1 g', route: 'INTRAVENOSA' });
    expect(batchSearchPath('A1')).toContain("ItemCode eq 'A1'");
    expect(mapBatches({ value: [{ Batch: 'L1', ExpirationDate: '2027-01-31T00:00:00Z' }, { Batch: 'L1' }] })).toEqual([
      { batch: 'L1', expirationDate: '2027-01-31' },
    ]);
  });

  it('matches the SAP route with the form option', () => {
    const options = [{ id: 1, option_label: 'Oral' }, { id: 2, option_label: 'Intravenosa' }, { id: 3, option_label: 'Otra' }];
    expect(matchOption(options, 'INTRAVENOSA')?.id).toBe(2);
    expect(matchOption(options, 'oral')?.id).toBe(1);
    expect(matchOption(options, '')).toBeNull();
  });
});
