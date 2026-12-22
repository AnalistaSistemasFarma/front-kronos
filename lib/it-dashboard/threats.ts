/**
 * Dashboard TI - «Alertas de ciberseguridad» panel (2026-12-10).
 *
 * Source: CISA «Known Exploited Vulnerabilities» catalog (public JSON, no key):
 * vulnerabilities confirmed as exploited in real attacks worldwide, updated
 * by CISA every working day. Only this public feed is downloaded; no company
 * data leaves SynerLink. Cached on the server for 30 minutes.
 */

export const KEV_URL = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';
const CACHE_MS = 30 * 60 * 1000;
const TIMEOUT_MS = 10_000;

export interface ThreatItem {
  cve: string;
  vendor: string;
  product: string;
  name: string;
  description: string;
  dateAdded: string;
  dueDate: string;
  ransomware: boolean;
  url: string;
  /** Action required by CISA, in English as published. */
  requiredAction: string;
  /** Vendor advisories cited by CISA (https only). */
  references: string[];
}

export interface ThreatFeed {
  source: string;
  updatedAt: string | null;
  fetchedAt: string;
  totalCatalog: number;
  last7Days: number;
  ransomwareLast30Days: number;
  items: ThreatItem[];
}

type KevEntry = {
  cveID?: string;
  vendorProject?: string;
  product?: string;
  vulnerabilityName?: string;
  shortDescription?: string;
  dateAdded?: string;
  dueDate?: string;
  knownRansomwareCampaignUse?: string;
  requiredAction?: string;
  notes?: string;
};

const PANEL_ITEMS = 15;

function parseReferences(notes: string | undefined): string[] {
  return String(notes ?? '')
    .split(/[\s;]+/)
    .filter((u) => u.startsWith('https://') && !u.includes('nvd.nist.gov'))
    .slice(0, 3);
}

/** Newest entries first; counts for the last 7 days and ransomware in the last 30. */
export function parseKev(json: unknown, now: Date = new Date(), limit = PANEL_ITEMS): Omit<ThreatFeed, 'fetchedAt'> {
  const src = (json && typeof json === 'object' ? json : {}) as { dateReleased?: string; vulnerabilities?: KevEntry[] };
  const list = Array.isArray(src.vulnerabilities) ? src.vulnerabilities : [];
  const items: ThreatItem[] = list
    .filter((v) => typeof v.cveID === 'string' && /^CVE-\d{4}-\d+$/.test(v.cveID))
    .map((v) => ({
      cve: v.cveID!,
      vendor: String(v.vendorProject ?? '').slice(0, 80),
      product: String(v.product ?? '').slice(0, 80),
      name: String(v.vulnerabilityName ?? '').slice(0, 200),
      description: String(v.shortDescription ?? '').slice(0, 400),
      dateAdded: String(v.dateAdded ?? ''),
      dueDate: String(v.dueDate ?? ''),
      ransomware: String(v.knownRansomwareCampaignUse ?? '').toLowerCase() === 'known',
      url: `https://nvd.nist.gov/vuln/detail/${v.cveID}`,
      requiredAction: String(v.requiredAction ?? '').slice(0, 600),
      references: parseReferences(v.notes),
    }))
    .sort((a, b) => b.dateAdded.localeCompare(a.dateAdded) || b.cve.localeCompare(a.cve));
  const since = (days: number) => new Date(now.getTime() - days * 86400000).toISOString().slice(0, 10);
  return {
    source: 'CISA · Known Exploited Vulnerabilities',
    updatedAt: src.dateReleased ?? null,
    totalCatalog: items.length,
    last7Days: items.filter((i) => i.dateAdded >= since(7)).length,
    ransomwareLast30Days: items.filter((i) => i.ransomware && i.dateAdded >= since(30)).length,
    items: items.slice(0, limit),
  };
}

let cache: { at: number; feed: ThreatFeed; all: ThreatItem[] } | null = null;

export async function loadThreatFeed(fetcher: typeof fetch = fetch, now: Date = new Date()): Promise<ThreatFeed> {
  if (cache && now.getTime() - cache.at < CACHE_MS) return cache.feed;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetcher(KEV_URL, { signal: controller.signal, cache: 'no-store', headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`CISA respondió ${res.status}`);
    const full = parseKev(await res.json(), now, Number.MAX_SAFE_INTEGER);
    const feed: ThreatFeed = { ...full, items: full.items.slice(0, PANEL_ITEMS), fetchedAt: now.toISOString() };
    cache = { at: now.getTime(), feed, all: full.items };
    return feed;
  } catch (err) {
    // Keep showing the last good copy when the source is down.
    if (cache) return cache.feed;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** One alert of the whole catalog, or null when it is not there. */
export async function findThreat(cve: string): Promise<ThreatItem | null> {
  await loadThreatFeed();
  return cache?.all.find((t) => t.cve === cve) ?? null;
}

export function resetThreatCache(): void {
  cache = null;
}
