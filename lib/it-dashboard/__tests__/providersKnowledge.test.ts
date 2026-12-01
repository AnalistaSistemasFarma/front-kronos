import { describe, expect, it } from 'vitest';
import { validateInternetInput } from '../internet';
import { hasManualsType, validateSoftwareUpdate } from '../knowledge';
import { serviceProviderButtonLabel, validateServiceProvider } from '../serviceProvider';

describe('internet: secondary IPs and associated device', () => {
  it('keeps main and secondary IPs apart, without duplicates', () => {
    const r = validateInternetInput({
      provider: 'ETB',
      publicIp: '190.0.0.10',
      secondaryIps: ['190.0.0.11', '190.0.0.10', '190.0.0.11'],
      deviceOwnership: 'arriendo',
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.secondaryIps).toEqual(['190.0.0.11']);
  });
  it('rejects bad secondary IPs, secondary without main and bad ownership', () => {
    expect(validateInternetInput({ provider: 'ETB', publicIp: '190.0.0.10', secondaryIps: ['nope'] }).ok).toBe(false);
    expect(validateInternetInput({ provider: 'ETB', secondaryIps: ['190.0.0.11'] }).ok).toBe(false);
    expect(validateInternetInput({ provider: 'ETB', deviceOwnership: 'prestado' }).ok).toBe(false);
  });
});

describe('service providers', () => {
  it('requires the name; validates e-mail, website and dates', () => {
    expect(validateServiceProvider({ name: 'Soporte SAS', email: 'a@b.co', website: 'https://soporte.co' }).ok).toBe(true);
    const bad = validateServiceProvider({ email: 'x', website: 'soporte', startDate: '2026-12-10', endDate: '2026-12-01' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(['email', 'endDate', 'name', 'website']);
    expect(serviceProviderButtonLabel({ label: '', name: 'Soporte SAS' }, 0)).toBe('Soporte SAS');
  });
});

describe('knowledge repository', () => {
  it('hardware with manuals', () => {
    expect(hasManualsType('IMPRESORAS')).toBe(true);
    expect(hasManualsType('BIOMETRICO')).toBe(true);
    expect(hasManualsType('DVR')).toBe(true);
    expect(hasManualsType('COMPUTADORES')).toBe(false);
  });
  it('software updates need a date and a version or description', () => {
    expect(validateSoftwareUpdate({ updateDate: '2026-12-01', version: '2.4' }).ok).toBe(true);
    expect(validateSoftwareUpdate({ updateDate: '2026-12-01' }).ok).toBe(false);
    expect(validateSoftwareUpdate({ updateDate: 'x', version: '1' }).ok).toBe(false);
  });
});
