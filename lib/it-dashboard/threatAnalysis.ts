import type { ThreatItem } from './threats';

/**
 * Dashboard TI - impact of one cybersecurity alert on each company (2026-12-22).
 *
 * Compares the vendor and product of the alert with everything registered in
 * the dashboard. It runs on the server with fixed rules: no company data is
 * sent anywhere. The catalog does not publish affected versions, so a match
 * means «possibly affected, check the version», never a confirmed exposure;
 * and no match only means nothing REGISTERED matches.
 */

export type RecordSource = 'hardware' | 'software' | 'internet' | 'telephony' | 'service' | 'monitoring';

export interface InventoryRecord {
  source: RecordSource;
  companyId: number;
  name: string;
  /** Brand / model / description text (without the operating system). */
  text: string;
  os?: string;
  version?: string;
  /** Asset type and subtype (hardware only). */
  type?: string;
}

export type ImpactLevel = 'possible' | 'verify' | 'none' | 'no-data';
export type MatchReason = 'product' | 'vendor' | 'unknown-mobile';

export interface ImpactMatch {
  source: RecordSource;
  name: string;
  detail: string;
  reason: MatchReason;
}

export interface CompanyImpact {
  companyId: number;
  company: string;
  level: ImpactLevel;
  reviewed: number;
  possibleCount: number;
  verifyCount: number;
  /** Computers and servers without a registered operating system. */
  missingOs: number;
  matches: ImpactMatch[];
  actions: string[];
}

export interface ThreatAnalysis {
  threat: ThreatItem;
  companies: CompanyImpact[];
  analyzedAt: string;
}

export const MAX_MATCHES = 50;

/** Lower case, no accents, only letters and digits, padded with spaces. */
export function normalizeForMatch(value: string | null | undefined): string {
  const s = (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return ` ${s} `;
}

/** Whole-word search; words of 5+ letters also match as a prefix (iphone → iphone13). */
function hasKey(haystack: string, key: string): boolean {
  return key.length >= 5 ? haystack.includes(` ${key}`) : haystack.includes(` ${key} `);
}
const hasAny = (haystack: string, keys: string[]) => keys.some((k) => hasKey(haystack, k));

const VENDOR_ALIASES: Array<[string, string[]]> = [
  ['apple', ['iphone', 'ipad', 'macbook', 'imac']],
  ['google', ['chrome', 'google']],
  ['hewlett packard', ['hp', 'hpe', 'proliant']],
  ['hp', ['hpe', 'hewlett packard']],
  ['vmware', ['vmware', 'esxi', 'vsphere', 'vcenter']],
  ['broadcom', ['vmware', 'symantec']],
  ['fortinet', ['fortigate', 'forticlient', 'fortinet']],
  ['ubiquiti', ['ubiquiti', 'unifi']],
  ['tp link', ['tplink', 'tp link']],
  ['d link', ['dlink', 'd link']],
];

/** Product text of the alert → names that identify it in an inventory. */
const PRODUCT_ALIASES: Array<[string, string[]]> = [
  ['ios', ['iphone']],
  ['ipados', ['ipad']],
  ['macos', ['macbook', 'imac', 'macos', 'mac mini']],
  ['windows', ['windows']],
  ['chromium', ['chrome', 'chromium', 'microsoft edge']],
  ['chrome', ['google chrome', 'chrome']],
  ['android', ['android']],
  ['sql server', ['sql server']],
  ['office', ['microsoft office', 'office 365', 'microsoft 365']],
  ['exchange', ['exchange server']],
  ['integrated lights out', ['ilo']],
  ['esxi', ['esxi', 'vsphere']],
];
const LINUX_NAMES = ['linux', 'ubuntu', 'debian', 'centos', 'red hat', 'rocky'];
const ANDROID_BRANDS = ['samsung', 'galaxy', 'xiaomi', 'redmi', 'motorola', 'huawei', 'honor', 'oppo', 'vivo', 'android'];
const APPLE_MOBILE = ['iphone', 'ipad', 'apple'];
const MOBILE_TYPES = ['celular', 'smartphone', 'tablet', 'telefono movil'];
const COMPUTER_TYPES = ['computador', 'portatil', 'servidor', 'escritorio', 'laptop'];

/** Words too common to identify a product by themselves. */
const GENERIC = new Set(
  ('and the for with multiple product products platform server servers software system systems management manager service services ' +
    'security enterprise client desktop web mobile network networks cloud data center suite application applications module plugin ' +
    'kernel core engine gateway controller online device devices firmware router routers appliance edition standard professional')
    .split(' ')
);

const NETWORK_VENDORS = [
  'fortinet', 'cisco', 'palo alto', 'sonicwall', 'ivanti', 'citrix', 'mikrotik', 'ubiquiti', 'tp link', 'd link', 'zyxel',
  'juniper', 'f5', 'check point', 'watchguard', 'sophos', 'netgear', 'draytek', 'aruba',
];

interface ThreatKeys {
  vendorKeys: string[];
  aliasKeys: string[];
  productTokens: string[];
  productPhrase: string;
  apple: boolean;
  android: boolean;
}

function threatKeys(t: Pick<ThreatItem, 'vendor' | 'product'>): ThreatKeys {
  const vendor = normalizeForMatch(t.vendor);
  const product = normalizeForMatch(t.product);
  const vendorName = vendor.trim();
  const vendorKeys = [vendorName, ...VENDOR_ALIASES.filter(([k]) => vendor.includes(` ${k} `)).flatMap(([, v]) => v)].filter(Boolean);
  const aliasKeys = PRODUCT_ALIASES.filter(([k]) => product.includes(` ${k} `)).flatMap(([, v]) => v);
  if (vendorName === 'linux' || product.includes(' linux ')) aliasKeys.push(...LINUX_NAMES);
  const productTokens = product
    .trim()
    .split(' ')
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !GENERIC.has(w) && !vendor.includes(` ${w} `));
  return {
    vendorKeys,
    aliasKeys,
    productTokens,
    productPhrase: productTokens.some((w) => w.length >= 6) ? product.trim() : '',
    apple: product.includes(' ios ') || product.includes(' ipados '),
    android: product.includes(' android ') || vendorName === 'android',
  };
}

function matchRecord(k: ThreatKeys, r: InventoryRecord): MatchReason | null {
  const own = normalizeForMatch(`${r.name} ${r.text}`);
  const full = normalizeForMatch(`${r.name} ${r.text} ${r.os ?? ''} ${r.version ?? ''}`);
  if (hasAny(full, k.aliasKeys)) return 'product';
  if (k.productPhrase && hasKey(full, k.productPhrase)) return 'product';
  if (hasAny(full, k.vendorKeys) && hasAny(full, k.productTokens)) return 'product';
  if (r.source === 'hardware' && (k.apple || k.android) && hasAny(normalizeForMatch(r.type), MOBILE_TYPES)) {
    if (k.android && hasAny(full, ANDROID_BRANDS)) return 'product';
    if (!hasAny(full, ANDROID_BRANDS) && !hasAny(full, APPLE_MOBILE)) return 'unknown-mobile';
  }
  // The operating system is left out: «Microsoft Windows» would flag every PC for any Microsoft product.
  return hasAny(own, k.vendorKeys) ? 'vendor' : null;
}

function buildActions(t: ThreatItem, level: ImpactLevel, missingOs: number, k: ThreatKeys): string[] {
  const product = `${t.vendor} ${t.product}`.trim();
  if (level === 'no-data') {
    return [
      'Registrar el hardware, el software y los proveedores de esta empresa: sin inventario no se puede saber si la alerta la afecta.',
      `Mientras tanto, preguntar al responsable de la empresa si usan ${product}.`,
    ];
  }
  const actions: string[] = [];
  if (level === 'none') {
    actions.push(`Confirmar con el equipo de soporte que no se usa ${product} sin estar registrado en el tablero.`);
  } else {
    actions.push(`Revisar la versión instalada de ${product} en los registros listados y compararla con las versiones afectadas que publica el fabricante.`);
    actions.push('Si la versión está afectada, instalar la actualización del fabricante; primero en un equipo de prueba y luego en los demás.');
    if (k.apple || k.android) {
      actions.push('Activar las actualizaciones automáticas en los celulares y tabletas, y retirar del correo corporativo los que ya no reciban actualizaciones.');
    } else if (NETWORK_VENDORS.some((v) => normalizeForMatch(t.vendor).includes(` ${v} `))) {
      actions.push('Cerrar el acceso de administración desde internet, dejarlo solo por VPN o red interna, y revisar los usuarios administradores del equipo.');
    } else {
      actions.push('Si el servicio está publicado en internet, limitar el acceso mientras se actualiza.');
    }
    actions.push('Si no hay actualización disponible, aplicar la mitigación del fabricante o dejar de usar el producto hasta que la haya.');
    actions.push('Revisar los registros de acceso de los equipos afectados en busca de actividad extraña, porque esta falla ya se usa en ataques reales.');
    if (t.ransomware) {
      actions.push('Verificar hoy que haya un respaldo reciente, fuera de línea y probado: esta falla se usa en campañas de ransomware.');
    }
  }
  if (missingOs > 0) {
    actions.push(`Completar el sistema operativo de ${missingOs} equipo(s) que no lo tienen registrado, para que este análisis los tenga en cuenta.`);
  }
  return actions;
}

const LEVEL_ORDER: Record<ImpactLevel, number> = { possible: 0, verify: 1, 'no-data': 2, none: 3 };

export function analyzeThreat(
  threat: ThreatItem,
  companies: Array<{ id: number; name: string }>,
  records: InventoryRecord[],
  now: Date = new Date()
): ThreatAnalysis {
  const keys = threatKeys(threat);
  const result = companies.map((c): CompanyImpact => {
    const own = records.filter((r) => r.companyId === c.id);
    const matches: ImpactMatch[] = [];
    let missingOs = 0;
    for (const r of own) {
      if (r.source === 'hardware' && hasAny(normalizeForMatch(r.type), COMPUTER_TYPES)) {
        const os = normalizeForMatch(r.os).trim();
        if (!os || os === 'n a' || os === 'na') missingOs += 1;
      }
      const reason = matchRecord(keys, r);
      if (reason) matches.push({ source: r.source, name: r.name, detail: [r.text, r.os, r.version].filter(Boolean).join(' · ').slice(0, 200), reason });
    }
    const possibleCount = matches.filter((m) => m.reason === 'product').length;
    const verifyCount = matches.length - possibleCount;
    const level: ImpactLevel = !own.length ? 'no-data' : possibleCount ? 'possible' : verifyCount ? 'verify' : 'none';
    matches.sort((a, b) => Number(b.reason === 'product') - Number(a.reason === 'product'));
    return {
      companyId: c.id,
      company: c.name,
      level,
      reviewed: own.length,
      possibleCount,
      verifyCount,
      missingOs,
      matches: matches.slice(0, MAX_MATCHES),
      actions: buildActions(threat, level, missingOs, keys),
    };
  });
  result.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.company.localeCompare(b.company));
  return { threat, companies: result, analyzedAt: now.toISOString() };
}
