/**
 * Dashboard TI - Proveedores → service providers of each company (table
 * it_service_provider, 2026-12-01): main data of the provider and the service
 * it offers. Pure helpers.
 */

export interface ServiceProviderInput {
  label: string;
  name: string;
  taxId: string;
  service: string;
  contactName: string;
  phone: string;
  email: string;
  website: string;
  contractNumber: string;
  monthlyCost: number | null;
  startDate: string;
  endDate: string;
  notes: string;
}

export interface ServiceProvider extends ServiceProviderInput {
  id: number;
  companyId: number;
  company: string;
  updatedAt: string | null;
  updatedBy: string | null;
}

export const SERVICE_PROVIDER_LIMITS = {
  label: 100,
  name: 150,
  taxId: 30,
  service: 300,
  contactName: 150,
  phone: 50,
  email: 254,
  website: 300,
  contractNumber: 50,
  notes: 1000,
} as const;

export function serviceProviderButtonLabel(p: Pick<ServiceProviderInput, 'label' | 'name'>, index: number): string {
  return p.label.trim() || p.name.trim() || `Proveedor ${index + 1}`;
}

const asText = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

export type ServiceProviderValidation =
  | { ok: true; value: ServiceProviderInput }
  | { ok: false; errors: Partial<Record<keyof ServiceProviderInput, string>> };

export function validateServiceProvider(body: unknown): ServiceProviderValidation {
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const t = {
    label: asText(src.label),
    name: asText(src.name),
    taxId: asText(src.taxId),
    service: asText(src.service),
    contactName: asText(src.contactName),
    phone: asText(src.phone),
    email: asText(src.email).toLowerCase(),
    website: asText(src.website),
    contractNumber: asText(src.contractNumber),
    notes: asText(src.notes),
  };
  const errors: Partial<Record<keyof ServiceProviderInput, string>> = {};
  for (const key of Object.keys(SERVICE_PROVIDER_LIMITS) as Array<keyof typeof SERVICE_PROVIDER_LIMITS>) {
    if (t[key].length > SERVICE_PROVIDER_LIMITS[key]) errors[key] = `Máximo ${SERVICE_PROVIDER_LIMITS[key]} caracteres`;
  }
  if (!t.name) errors.name = 'Escriba el nombre del proveedor';
  if (t.email && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(t.email)) errors.email = 'Correo no válido';
  if (t.website && !/^https?:\/\/\S+\.\S+$/i.test(t.website)) errors.website = 'Escriba la dirección completa, con https://';
  const startDate = asText(src.startDate);
  const endDate = asText(src.endDate);
  if (startDate && !isDate(startDate)) errors.startDate = 'Fecha no válida';
  if (endDate && !isDate(endDate)) errors.endDate = 'Fecha no válida';
  if (startDate && endDate && !errors.startDate && !errors.endDate && endDate < startDate) errors.endDate = 'No puede ser anterior al inicio';
  let monthlyCost: number | null = null;
  if (src.monthlyCost != null && src.monthlyCost !== '') {
    const n = Number(src.monthlyCost);
    if (!Number.isFinite(n) || n < 0 || n > 1e13) errors.monthlyCost = 'Valor no válido';
    else monthlyCost = Math.round(n * 100) / 100;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { ...t, monthlyCost, startDate, endDate } };
}
