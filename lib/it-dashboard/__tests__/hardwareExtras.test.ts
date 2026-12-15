import { describe, expect, it } from 'vitest';
import {
  addMonths,
  computeDepreciation,
  defaultUsefulLifeMonths,
  defaultWarrantyMonths,
  isPortAssetType,
  isPrinterType,
  monthsBetween,
  portOccupation,
  validateExtra,
  validatePort,
  validateSupply,
  warrantyStatus,
} from '../hardwareExtras';

describe('depreciation (straight line, monthly)', () => {
  it('months between dates and adding months', () => {
    expect(monthsBetween('2025-01-15', '2026-01-15')).toBe(12);
    expect(monthsBetween('2025-01-15', '2026-01-14')).toBe(11);
    expect(monthsBetween('2026-02-01', '2025-01-01')).toBe(0);
    expect(addMonths('2025-01-31', 1)).toBe('2025-02-28');
  });

  it('computes monthly value, accumulated and book value', () => {
    const d = computeDepreciation(6_000_000, '2025-12-01', 60, '2026-12-01')!;
    expect(d.monthly).toBe(100_000);
    expect(d.elapsedMonths).toBe(12);
    expect(d.accumulated).toBe(1_200_000);
    expect(d.bookValue).toBe(4_800_000);
    expect(d.percent).toBe(20);
    expect(d.endDate).toBe('2030-12-01');
    const done = computeDepreciation(1000, '2015-01-01', 60, '2026-12-01')!;
    expect(done.bookValue).toBe(0);
    expect(computeDepreciation(null, '2025-01-01', 60, '2026-12-01')).toBeNull();
    expect(defaultUsefulLifeMonths('CELULARES')).toBe(36);
    expect(defaultUsefulLifeMonths('COMPUTADORES')).toBe(60);
  });
});

describe('warranty', () => {
  it('ThinkPad 36 months, ThinkBook 12 months', () => {
    expect(defaultWarrantyMonths('ThinkPad E14 Gen 5', null)).toBe(36);
    expect(defaultWarrantyMonths('MODELO', 'Portátil ThinkBook 15')).toBe(12);
    expect(defaultWarrantyMonths('Latitude 5440', 'PC')).toBeNull();
  });
  it('status', () => {
    expect(warrantyStatus('2026-11-30', '2026-12-01')).toBe('expired');
    expect(warrantyStatus('2027-01-10', '2026-12-01')).toBe('due_soon');
    expect(warrantyStatus('2028-01-10', '2026-12-01')).toBe('valid');
    expect(warrantyStatus(null, '2026-12-01')).toBe('unknown');
  });
});

describe('types and validation', () => {
  it('detects printers and port devices', () => {
    expect(isPrinterType('IMPRESORAS')).toBe(true);
    expect(isPortAssetType('SWITCH')).toBe(true);
    expect(isPortAssetType('DVR')).toBe(true);
    expect(isPortAssetType('SERVIDOR')).toBe(false);
  });
  it('validates extra, supplies and ports', () => {
    expect(validateExtra({ usefulLifeMonths: 60, warrantyMonths: 36 }).ok).toBe(true);
    expect(validateExtra({ usefulLifeMonths: 0 }).ok).toBe(false);
    expect(validateSupply({ purchaseDate: '2026-12-01', item: 'toner', quantity: 2, cost: '150000' }).ok).toBe(true);
    expect(validateSupply({ purchaseDate: 'x', item: 'toner' }).ok).toBe(false);
    expect(validateSupply({ purchaseDate: '2026-12-01', item: 'papel' }).ok).toBe(false);
    expect(validatePort({ portNumber: '1', status: 'ocupado' }).ok).toBe(true);
    expect(validatePort({ portNumber: '', status: 'ocupado' }).ok).toBe(false);
  });
  it('port occupation', () => {
    expect(portOccupation([{ status: 'ocupado' }, { status: 'libre' }, { status: 'danado' }, { status: 'ocupado' }])).toEqual({
      total: 4,
      used: 2,
      free: 1,
      damaged: 1,
      percent: 50,
    });
  });
});
