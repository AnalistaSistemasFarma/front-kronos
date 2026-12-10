/**
 * "Zona" of an OLP sale (pure).
 *
 * The OLP SAP company has no territories (OTER only has "-Sin territorio-"), no
 * zone field on customers or sales employees and no zone UDF. The only
 * geography on every invoice and credit note is the ship-to department (DANE
 * code in TaxExtension.StateS) and city (TaxExtension.CityS). So "zona" is the
 * Colombian natural region of the ship-to department; documents shipped
 * outside Colombia are "Exterior".
 *
 * "Zona Franca" is not a zone in OLP data: it only appears inside one customer
 * name (e.g. "... SOACHA ZONA FRANCA S A S"), so it is reachable through the
 * customer dimension, not through "zona".
 */

/** DANE department code -> name. */
export const DEPARTMENTS: Readonly<Record<string, string>> = {
  '05': 'Antioquia',
  '08': 'Atlántico',
  '11': 'Bogotá D.C.',
  '13': 'Bolívar',
  '15': 'Boyacá',
  '17': 'Caldas',
  '18': 'Caquetá',
  '19': 'Cauca',
  '20': 'Cesar',
  '23': 'Córdoba',
  '25': 'Cundinamarca',
  '27': 'Chocó',
  '41': 'Huila',
  '44': 'La Guajira',
  '47': 'Magdalena',
  '50': 'Meta',
  '52': 'Nariño',
  '54': 'Norte de Santander',
  '63': 'Quindío',
  '66': 'Risaralda',
  '68': 'Santander',
  '70': 'Sucre',
  '73': 'Tolima',
  '76': 'Valle del Cauca',
  '81': 'Arauca',
  '85': 'Casanare',
  '86': 'Putumayo',
  '88': 'San Andrés y Providencia',
  '91': 'Amazonas',
  '94': 'Guainía',
  '95': 'Guaviare',
  '97': 'Vaupés',
  '99': 'Vichada',
};

const REGION_OF: Readonly<Record<string, string>> = {
  '08': 'Caribe',
  '13': 'Caribe',
  '20': 'Caribe',
  '23': 'Caribe',
  '44': 'Caribe',
  '47': 'Caribe',
  '70': 'Caribe',
  '88': 'Caribe',
  '05': 'Andina',
  '11': 'Andina',
  '15': 'Andina',
  '17': 'Andina',
  '25': 'Andina',
  '41': 'Andina',
  '54': 'Andina',
  '63': 'Andina',
  '66': 'Andina',
  '68': 'Andina',
  '73': 'Andina',
  '19': 'Pacífico',
  '27': 'Pacífico',
  '52': 'Pacífico',
  '76': 'Pacífico',
  '50': 'Orinoquía',
  '81': 'Orinoquía',
  '85': 'Orinoquía',
  '99': 'Orinoquía',
  '18': 'Amazonía',
  '86': 'Amazonía',
  '91': 'Amazonía',
  '94': 'Amazonía',
  '95': 'Amazonía',
  '97': 'Amazonía',
};

export const NO_ZONE = 'Sin zona';
export const ABROAD = 'Exterior';

/** Normalizes a DANE department code ("5" -> "05"); null when it is not one. */
export function departmentCode(state: unknown): string | null {
  if (state === null || state === undefined) return null;
  const s = String(state).trim();
  if (!/^\d{1,2}$/.test(s)) return null;
  const code = s.padStart(2, '0');
  return DEPARTMENTS[code] ? code : null;
}

export function zoneOf(country: unknown, state: unknown): string {
  const c = country === null || country === undefined ? '' : String(country).trim().toUpperCase();
  if (c && c !== 'CO') return ABROAD;
  const code = departmentCode(state);
  return code ? (REGION_OF[code] ?? NO_ZONE) : NO_ZONE;
}

export function departmentOf(country: unknown, state: unknown): string {
  const c = country === null || country === undefined ? '' : String(country).trim().toUpperCase();
  if (c && c !== 'CO') return ABROAD;
  const code = departmentCode(state);
  return code ? DEPARTMENTS[code] : 'Sin departamento';
}
