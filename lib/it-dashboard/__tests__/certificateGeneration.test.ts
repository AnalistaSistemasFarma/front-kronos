import { describe, expect, it } from 'vitest';
import { nextGenerationDate, validateSoftwareInput } from '../software';

describe('certificate generation dates', () => {
  it('adds the period to the generation date', () => {
    expect(nextGenerationDate('2026-10-05', 1)).toBe('2026-11-05');
    expect(nextGenerationDate('2026-10-05', 3)).toBe('2027-01-05');
    expect(nextGenerationDate('2026-10-05', 6)).toBe('2027-04-05');
    expect(nextGenerationDate('2026-10-05', 12)).toBe('2027-10-05');
  });

  it('uses the last day of shorter months and is empty without data', () => {
    expect(nextGenerationDate('2027-01-31', 1)).toBe('2027-02-28');
    expect(nextGenerationDate('2026-11-30', 3)).toBe('2027-02-28');
    expect(nextGenerationDate('2028-02-29', 12)).toBe('2029-02-28');
    expect(nextGenerationDate('2026-12-31', 6)).toBe('2027-06-30');
    expect(nextGenerationDate('', 3)).toBe('');
    expect(nextGenerationDate('2026-10-05', null)).toBe('');
  });

  it('validates the fields and keeps them only for certificates', () => {
    const cert = { companyId: 8, kind: 'certificado', description: 'example.com', generationDate: '2026-10-05', generationMonths: 3 };
    const ok = validateSoftwareInput(cert);
    expect(ok.ok && [ok.value.generationDate, ok.value.generationMonths]).toEqual(['2026-10-05', 3]);
    const software = validateSoftwareInput({ ...cert, kind: 'software' });
    expect(software.ok && [software.value.generationDate, software.value.generationMonths]).toEqual(['', null]);
    expect(validateSoftwareInput({ ...cert, generationMonths: 2 }).ok).toBe(false);
    expect(validateSoftwareInput({ ...cert, generationDate: '' }).ok).toBe(false);
    expect(validateSoftwareInput({ ...cert, generationDate: '2026-02-30' }).ok).toBe(false);
  });
});
