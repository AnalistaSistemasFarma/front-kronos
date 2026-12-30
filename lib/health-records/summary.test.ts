import { describe, expect, it } from 'vitest';
import {
  chartSummary,
  countByFilter,
  daysToExpiry,
  expiryState,
  matchesStateFilter,
  recordState,
  type SummaryRecord,
} from './summary';

const NOW = new Date(2026, 11, 30, 15, 0); // 30 Dec 2026, afternoon (local)

const rec = (over: Partial<SummaryRecord>): SummaryRecord => ({ company: 'Farmalógica', ...over });

describe('recordState', () => {
  it('reads the SAP values without caring about case or accents', () => {
    expect(recordState('Activo')).toBe('active');
    expect(recordState(' ACTIVO ')).toBe('active');
    expect(recordState('Inactivo')).toBe('inactive');
    expect(recordState('')).toBe('unknown');
    expect(recordState(undefined)).toBe('unknown');
    expect(recordState('Suspendido')).toBe('unknown');
  });
});

describe('expiry', () => {
  it('counts calendar days and ignores the time of day', () => {
    expect(daysToExpiry('2026-12-30', NOW)).toBe(0);
    expect(daysToExpiry('2026-12-31T00:00:00Z', NOW)).toBe(1);
    expect(daysToExpiry('2026-12-29', NOW)).toBe(-1);
    expect(daysToExpiry('', NOW)).toBeNull();
    expect(daysToExpiry('sin fecha', NOW)).toBeNull();
  });

  it('classifies expired, within 90 days, later and without date', () => {
    expect(expiryState(-1)).toBe('expired');
    expect(expiryState(0)).toBe('expiring');
    expect(expiryState(90)).toBe('expiring');
    expect(expiryState(91)).toBe('valid');
    expect(expiryState(null)).toBe('none');
  });
});

describe('filters and counts', () => {
  const records = [
    rec({ status: 'Activo', expiryDate: '2027-01-15' }), // active, expiring
    rec({ status: 'Activo', expiryDate: '2029-05-01' }), // active, valid
    rec({ status: 'Inactivo', expiryDate: '2025-03-01' }), // inactive, expired
    rec({ status: '', expiryDate: null }), // unknown, no date
  ];

  it('counts every tile', () => {
    expect(countByFilter(records, NOW)).toEqual({ all: 4, active: 2, inactive: 1, expiring: 1, expired: 1 });
  });

  it('filters by status and by expiry', () => {
    expect(records.filter((r) => matchesStateFilter(r, 'active', NOW))).toHaveLength(2);
    expect(records.filter((r) => matchesStateFilter(r, 'inactive', NOW))).toHaveLength(1);
    expect(records.filter((r) => matchesStateFilter(r, 'expiring', NOW))).toHaveLength(1);
    expect(records.filter((r) => matchesStateFilter(r, 'expired', NOW))).toHaveLength(1);
    expect(records.filter((r) => matchesStateFilter(r, 'all', NOW))).toHaveLength(4);
  });
});

describe('chartSummary', () => {
  it('groups by status, company, month and country', () => {
    const summary = chartSummary(
      [
        rec({ status: 'Activo', expiryDate: '2026-12-31', country: 'Colombia' }),
        rec({ status: 'Activo', expiryDate: '2027-11-10', country: 'colombia' }),
        rec({ status: 'Inactivo', expiryDate: '2028-02-01', country: 'Perú' }),
        rec({ company: 'OneLatamPharma', status: 'Inactivo', expiryDate: '2024-01-01', country: '' }),
        rec({ company: 'OneLatamPharma', status: undefined, expiryDate: undefined, country: 'Chile' }),
      ],
      NOW
    );

    expect(summary.total).toBe(5);
    expect(summary.byState).toEqual({ active: 2, inactive: 2, unknown: 1 });
    expect(summary.byCompany).toEqual([
      { company: 'Farmalógica', active: 2, inactive: 1, unknown: 0 },
      { company: 'OneLatamPharma', active: 0, inactive: 1, unknown: 1 },
    ]);
    expect(summary.expiryByMonth).toHaveLength(12);
    expect(summary.expiryByMonth[0]).toEqual({ key: '2026-12', label: 'dic 2026', count: 1 });
    expect(summary.expiryByMonth[11]).toEqual({ key: '2027-11', label: 'nov 2027', count: 1 });
    expect(summary.expired).toBe(1);
    expect(summary.withoutExpiry).toBe(1);
    expect(summary.byCountry[0]).toEqual({ country: 'COLOMBIA', count: 2 });
    expect(summary.byCountry.map((c) => c.country)).toContain('SIN PAÍS');
  });

  it('groups the countries beyond the top 8 as «Otros»', () => {
    const records = Array.from({ length: 10 }, (_, i) => rec({ country: `PAIS ${i}` }));
    const summary = chartSummary(records, NOW);
    expect(summary.byCountry).toHaveLength(9);
    expect(summary.byCountry[8]).toEqual({ country: 'Otros', count: 2 });
  });
});
