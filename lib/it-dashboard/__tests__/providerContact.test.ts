import { describe, expect, it } from 'vitest';
import { hasProviderContact, validateProviderContact } from '../providerContact';
import { validateInternetInput } from '../internet';
import { validateTelephonyInput } from '../telephony';

describe('provider contact', () => {
  it('accepts NIT, phone and e-mail and lowercases the e-mail', () => {
    const r = validateProviderContact({ providerTaxId: '830.122.566-1', contactName: 'Mesa ETB', contactPhone: '+57 601 377 7777', contactEmail: 'Soporte@ETB.com' });
    expect(r.errors).toEqual({});
    expect(r.value.contactEmail).toBe('soporte@etb.com');
    expect(hasProviderContact(r.value)).toBe(true);
  });

  it('rejects a bad NIT, phone or e-mail', () => {
    const r = validateProviderContact({ providerTaxId: 'abc', contactPhone: 'llamar', contactEmail: 'x@' });
    expect(Object.keys(r.errors).sort()).toEqual(['contactEmail', 'contactPhone', 'providerTaxId']);
  });

  it('is part of internet and telephony records', () => {
    const i = validateInternetInput({ provider: 'ETB', providerTaxId: '830122566', contactName: 'Ana' });
    expect(i.ok && i.value.contactName).toBe('Ana');
    const t = validateTelephonyInput({ provider: 'Claro', contactEmail: 'malo' });
    expect(t.ok).toBe(false);
    if (!t.ok) expect(t.errors.contactEmail).toBeDefined();
  });
});
