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
};

/** Newest entries first; counts for the last 7 days and ransomware in the last 30. */
export function parseKev(json: unknown, now: Date = new Date(), limit = 15): Omit<ThreatFeed, 'fetchedAt'> {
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

let cache: { at: number; feed: ThreatFeed } | null = null;

export async function loadThreatFeed(fetcher: typeof fetch = fetch, now: Date = new Date()): Promise<ThreatFeed> {
  if (cache && now.getTime() - cache.at < CACHE_MS) return cache.feed;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetcher(KEV_URL, { signal: controller.signal, cache: 'no-store', headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`CISA respondió ${res.status}`);
    const feed: ThreatFeed = { ...parseKev(await res.json(), now), fetchedAt: now.toISOString() };
    cache = { at: now.getTime(), feed };
    return feed;
  } catch (err) {
    // Keep showing the last good copy when the source is down.
    if (cache) return cache.feed;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function resetThreatCache(): void {
  cache = null;
}
