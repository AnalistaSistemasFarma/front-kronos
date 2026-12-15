/**
 * BIOMEDICAL ENGINEERING · REGIONS (2026-12-15; CCAA meeting 2026-12-14: filters by department and city, the
 * commercial zones Santander, Costa, Centro, Occidente and Antioquia, and a map of Colombia).
 * The equipment only stores the city as text, so the department comes from this dictionary and the zone from
 * the department. The zone of each department is PROVISIONAL until Byron Guerrero confirms it.
 */

export const COMMERCIAL_ZONES = ['Costa', 'Santander', 'Antioquia', 'Centro', 'Occidente'] as const;
export type CommercialZone = (typeof COMMERCIAL_ZONES)[number];

export const ZONE_COLORS: Record<CommercialZone, string> = {
  Costa: '#f59f00',
  Santander: '#e8590c',
  Antioquia: '#37b24d',
  Centro: '#1c7ed6',
  Occidente: '#7048e8',
};

/** Department (DANE code) → commercial zone. */
export const DEPARTMENT_ZONE: Record<string, CommercialZone> = {
  '08': 'Costa', // Atlántico
  '13': 'Costa', // Bolívar
  '20': 'Costa', // Cesar
  '23': 'Costa', // Córdoba
  '44': 'Costa', // La Guajira
  '47': 'Costa', // Magdalena
  '70': 'Costa', // Sucre
  '68': 'Santander',
  '54': 'Santander', // Norte de Santander
  '81': 'Santander', // Arauca
  '05': 'Antioquia',
  '27': 'Antioquia', // Chocó
  '11': 'Centro', // Bogotá
  '25': 'Centro', // Cundinamarca
  '15': 'Centro', // Boyacá
  '50': 'Centro', // Meta
  '85': 'Centro', // Casanare
  '73': 'Centro', // Tolima
  '41': 'Centro', // Huila
  '18': 'Centro', // Caquetá
  '95': 'Centro', // Guaviare
  '99': 'Centro', // Vichada
  '94': 'Centro', // Guainía
  '97': 'Centro', // Vaupés
  '91': 'Centro', // Amazonas
  '76': 'Occidente', // Valle del Cauca
  '19': 'Occidente', // Cauca
  '52': 'Occidente', // Nariño
  '86': 'Occidente', // Putumayo
  '17': 'Occidente', // Caldas
  '63': 'Occidente', // Quindío
  '66': 'Occidente', // Risaralda
};

/** Department names for the screen (the map source writes them in capitals without accents). */
export const DEPARTMENT_NAMES: Record<string, string> = {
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
  '91': 'Amazonas',
  '94': 'Guainía',
  '95': 'Guaviare',
  '97': 'Vaupés',
  '99': 'Vichada',
};

export const normalizeCity = (s: string | null | undefined) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/ d c$/, '');

/** City (normalized) → department (DANE code). Capitals plus the cities in the OLP inventory and site list. */
const CITY_DEPARTMENT: Record<string, string> = {
  bogota: '11',
  'santa fe de bogota': '11',
  soacha: '25',
  cajica: '25',
  chia: '25',
  zipaquira: '25',
  facatativa: '25',
  fusagasuga: '25',
  girardot: '25',
  mosquera: '25',
  funza: '25',
  medellin: '05',
  envigado: '05',
  itagui: '05',
  bello: '05',
  rionegro: '05',
  sabaneta: '05',
  'santa fe de antioquia': '05',
  'puerto berrio': '05',
  apartado: '05',
  barranquilla: '08',
  soledad: '08',
  cartagena: '13',
  magangue: '13',
  tunja: '15',
  duitama: '15',
  sogamoso: '15',
  manizales: '17',
  florencia: '18',
  popayan: '19',
  valledupar: '20',
  aguachica: '20',
  monteria: '23',
  montelibano: '23',
  quibdo: '27',
  neiva: '41',
  riohacha: '44',
  'santa marta': '47',
  villavicencio: '50',
  pasto: '52',
  ipiales: '52',
  tumaco: '52',
  cucuta: '54',
  ocana: '54',
  armenia: '63',
  calarca: '63',
  'la tebaida': '63',
  pereira: '66',
  dosquebradas: '66',
  bucaramanga: '68',
  barrancabermeja: '68',
  floridablanca: '68',
  giron: '68',
  piedecuesta: '68',
  'san vicente de chucuri': '68',
  'san vicente chucuri': '68',
  sincelejo: '70',
  ibague: '73',
  cali: '76',
  'santiago de cali': '76',
  tulua: '76',
  cartago: '76',
  palmira: '76',
  buga: '76',
  jamundi: '76',
  buenaventura: '76',
  arauca: '81',
  yopal: '85',
  mocoa: '86',
  leticia: '91',
  inirida: '94',
  'san jose del guaviare': '95',
  mitu: '97',
  'puerto carreno': '99',
};

export function cityDepartment(city: string | null | undefined): string | null {
  return CITY_DEPARTMENT[normalizeCity(city)] ?? null;
}

export function departmentZone(code: string | null | undefined): CommercialZone | null {
  return code ? (DEPARTMENT_ZONE[code] ?? null) : null;
}

export interface CityCount {
  city: string;
  status: string;
  count: number;
}

export interface RegionDepartment {
  code: string;
  name: string;
  zone: CommercialZone | null;
  total: number;
  byStatus: Record<string, number>;
  cities: { city: string; total: number }[];
}

export interface RegionSummary {
  departments: RegionDepartment[];
  zones: { zone: CommercialZone; total: number; departments: number }[];
  /** Cities that are not in the dictionary (to add them or fix the text). */
  unknownCities: { city: string; total: number }[];
  /** Equipment without a city. */
  withoutCity: number;
  total: number;
}

/** Groups the equipment count by city and status into departments and zones. */
export function summarizeRegions(rows: readonly CityCount[]): RegionSummary {
  const departments = new Map<string, RegionDepartment & { cityMap: Map<string, number> }>();
  const unknown = new Map<string, number>();
  let withoutCity = 0;
  let total = 0;
  for (const r of rows) {
    total += r.count;
    const city = (r.city ?? '').trim();
    if (!city || normalizeCity(city) === 'no aplica') {
      withoutCity += r.count;
      continue;
    }
    const code = cityDepartment(city);
    if (!code) {
      unknown.set(city, (unknown.get(city) ?? 0) + r.count);
      continue;
    }
    const dep =
      departments.get(code) ??
      { code, name: DEPARTMENT_NAMES[code] ?? code, zone: departmentZone(code), total: 0, byStatus: {}, cities: [], cityMap: new Map<string, number>() };
    dep.total += r.count;
    dep.byStatus[r.status] = (dep.byStatus[r.status] ?? 0) + r.count;
    dep.cityMap.set(city, (dep.cityMap.get(city) ?? 0) + r.count);
    departments.set(code, dep);
  }
  const list = [...departments.values()]
    .map(({ cityMap, ...d }) => ({ ...d, cities: [...cityMap].map(([city, n]) => ({ city, total: n })).sort((a, b) => b.total - a.total) }))
    .sort((a, b) => b.total - a.total);
  const zones = COMMERCIAL_ZONES.map((zone) => {
    const ds = list.filter((d) => d.zone === zone);
    return { zone, total: ds.reduce((a, d) => a + d.total, 0), departments: ds.length };
  });
  return {
    departments: list,
    zones,
    unknownCities: [...unknown].map(([city, n]) => ({ city, total: n })).sort((a, b) => b.total - a.total),
    withoutCity,
    total,
  };
}
