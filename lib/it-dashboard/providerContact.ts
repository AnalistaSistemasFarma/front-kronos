/**
 * Dashboard TI - basic contact data of the provider of an internet channel or
 * telephone service (2026-12-01): shown in the small «Contacto» window and
 * edited from the record's «Editar» form. Pure helpers.
 */

export interface ProviderContact {
  /** NIT of the provider. */
  providerTaxId: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
}

export const EMPTY_PROVIDER_CONTACT: ProviderContact = {
  providerTaxId: '',
  contactName: '',
  contactPhone: '',
  contactEmail: '',
};

export const PROVIDER_CONTACT_LIMITS: Record<keyof ProviderContact, number> = {
  providerTaxId: 30,
  contactName: 150,
  contactPhone: 50,
  contactEmail: 254,
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^[0-9+()\-\s.ext]+$/i;
const TAX_ID = /^[0-9.\-\s]+$/;

const asText = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());

export function hasProviderContact(c: ProviderContact): boolean {
  return Boolean(c.providerTaxId || c.contactName || c.contactPhone || c.contactEmail);
}

/** Reads and validates the contact fields of a request body. Every field is optional. */
export function validateProviderContact(src: Record<string, unknown>): {
  value: ProviderContact;
  errors: Partial<Record<keyof ProviderContact, string>>;
} {
  const value: ProviderContact = {
    providerTaxId: asText(src.providerTaxId),
    contactName: asText(src.contactName),
    contactPhone: asText(src.contactPhone),
    contactEmail: asText(src.contactEmail).toLowerCase(),
  };
  const errors: Partial<Record<keyof ProviderContact, string>> = {};
  for (const key of Object.keys(PROVIDER_CONTACT_LIMITS) as Array<keyof ProviderContact>) {
    if (value[key].length > PROVIDER_CONTACT_LIMITS[key]) errors[key] = `Máximo ${PROVIDER_CONTACT_LIMITS[key]} caracteres`;
  }
  if (value.providerTaxId && !errors.providerTaxId && !TAX_ID.test(value.providerTaxId)) {
    errors.providerTaxId = 'Solo números, puntos y guion (900.123.456-7)';
  }
  if (value.contactPhone && !errors.contactPhone && !PHONE.test(value.contactPhone)) {
    errors.contactPhone = 'Solo números, espacios, +, guiones y paréntesis';
  }
  if (value.contactEmail && !errors.contactEmail && !EMAIL.test(value.contactEmail)) errors.contactEmail = 'Correo no válido';
  return { value, errors };
}
