/**
 * API SAP status (2026-11-27) — PURE functions: no network, no database and no `server-only`.
 * Used by the /api/api-sap-status route (server) and its tests.
 *
 * Servers to watch, in `SAP_API_SERVERS` (optional):
 *   SAP_API_SERVERS="Pruebas|https://api-pruebas.ejemplo;Producción|https://api-prod.ejemplo"
 * Without that variable only `SAP_API_URL` is watched (the server SynerLink really uses).
 * Status only: nothing in the API is changed from here.
 */
import { brandName, brandText } from '../brand/config';

/** URL of the «Qué es y estado» sub-page (its own subprocess, see prisma/manual/2026-11-27-api-sap-acerca-*.sql). */
export const API_SAP_INFO_URL = '/process/api-sap/acerca';

export type ApiSapServer = {
  id: string;
  label: string;
  url: string;
  /** It is `SAP_API_URL`: the server SynerLink gets its data from today. */
  inUse: boolean;
};

export type ApiSapSource = 'service-layer' | 'espejo';

export type ServerProbe = {
  id: string;
  label: string;
  host: string;
  inUse: boolean;
  /** /health answered 200 with {"ok":true}. */
  ok: boolean;
  status: number | null;
  latencyMs: number | null;
  source: ApiSapSource | null;
  /**
   * A request WITHOUT a token: 401 = protected (good); 403 = the SynerLink IP is not in
   * ALLOWED_IPS (also protected); any other code = the API does not require a token (serious). null = could not test.
   */
  guardStatus: number | null;
  error: string | null;
  checkedAt: string;
};

export type Tone = 'ok' | 'warning' | 'critical' | 'info' | 'idle';

export type Finding = { id: string; title: string; detail: string; tone: Tone };

export type Verdict = { tone: Tone; kicker: string; headline: string; sub: string; findings: Finding[] };

/** Above this, /health is slow enough to be noticed in the portal. */
export const SLOW_MS = 1500;

function normalizeUrl(raw: string): string | null {
  const value = raw.trim().replace(/^["']|["']$/g, '');
  if (!value) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null; // never credentials in the URL
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

/** Reads `SAP_API_SERVERS` (and `SAP_API_URL`). Skips badly written entries instead of failing. */
export function parseServers(rawList: string | undefined, inUseUrl: string | undefined): ApiSapServer[] {
  const current = inUseUrl ? normalizeUrl(inUseUrl) : null;
  const out: ApiSapServer[] = [];
  const seen = new Set<string>();

  for (const part of (rawList ?? '').split(';')) {
    if (!part.trim()) continue;
    const sep = part.indexOf('|');
    const label = sep >= 0 ? part.slice(0, sep).trim() : '';
    const url = normalizeUrl(sep >= 0 ? part.slice(sep + 1) : part);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ id: `s${out.length + 1}`, label: label || hostOf(url), url, inUse: url === current });
  }

  if (current && !seen.has(current)) {
    out.unshift({ id: 's0', label: brandText('Servidor que usa SynerLink'), url: current, inUse: true });
  }
  return out;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** /health → data source. Old API versions do not report it (null). */
export function sourceOf(body: unknown): ApiSapSource | null {
  if (!body || typeof body !== 'object') return null;
  const source = (body as { source?: unknown }).source;
  return source === 'service-layer' || source === 'espejo' ? source : null;
}

export function isProtected(guardStatus: number | null): boolean | null {
  if (guardStatus == null) return null;
  return guardStatus === 401 || guardStatus === 403;
}

export const SOURCE_LABEL: Record<ApiSapSource, string> = {
  'service-layer': 'SAP directo (Service Layer)',
  espejo: 'Copia SQL de SAP (espejo)',
};

/** One-sentence summary and findings, from worst to best. */
export function verdictOf(probes: ServerProbe[]): Verdict {
  if (probes.length === 0) {
    return {
      tone: 'idle',
      kicker: 'Sin configurar',
      headline: 'No hay servidores de Nexo GSS para vigilar',
      sub: brandText('Configure SAP_API_URL (y si quiere SAP_API_SERVERS) en el servidor de SynerLink.'),
      findings: [],
    };
  }

  const findings: Finding[] = [];
  for (const p of probes) {
    const where = `${p.label} (${p.host})`;
    const prot = isProtected(p.guardStatus);
    if (!p.ok) {
      findings.push({
        id: `${p.id}-down`,
        title: `${where} no responde`,
        detail: p.error ?? (p.status ? `/health respondió ${p.status}.` : 'Sin respuesta.'),
        tone: p.inUse ? 'critical' : 'warning',
      });
      continue;
    }
    if (prot === false) {
      findings.push({
        id: `${p.id}-open`,
        title: `${where} responde sin token: está abierto`,
        detail: `Una consulta sin permiso (sin token) dio ${p.guardStatus}; debería rechazarla (401). Detenga el servicio y avise a Desarrollo.`,
        tone: 'critical',
      });
    }
    if (p.latencyMs != null && p.latencyMs > SLOW_MS) {
      findings.push({
        id: `${p.id}-slow`,
        title: `${where} está lenta`,
        detail: `Tardó ${Math.round(p.latencyMs)} ms en contestar (lo normal es menos de ${SLOW_MS} ms).`,
        tone: 'warning',
      });
    }
    if (p.guardStatus === 403) {
      findings.push({
        id: `${p.id}-ip`,
        title: `${where} no deja entrar a ${brandName()}`,
        detail: brandText('Nexo respondió 403: la dirección (IP) de SynerLink no está en su lista de permitidas (ALLOWED_IPS). Los datos siguen protegidos.'),
        tone: 'info',
      });
    }
    if (prot !== false && !(p.latencyMs != null && p.latencyMs > SLOW_MS)) {
      findings.push({
        id: `${p.id}-ok`,
        title: `${where} responde`,
        detail: [
          p.latencyMs != null ? `${Math.round(p.latencyMs)} ms` : null,
          p.source ? `lee de ${SOURCE_LABEL[p.source]}` : null,
          prot ? 'protegido: exige token' : null,
        ]
          .filter(Boolean)
          .join(' · '),
        tone: 'ok',
      });
    }
  }

  const rank: Record<Tone, number> = { critical: 0, warning: 1, info: 2, ok: 3, idle: 4 };
  findings.sort((a, b) => rank[a.tone] - rank[b.tone]);
  const worst = findings[0]?.tone ?? 'ok';
  const down = probes.filter((p) => !p.ok).length;
  const inUse = probes.find((p) => p.inUse);

  if (worst === 'critical') {
    const first = findings[0];
    return { tone: 'critical', kicker: 'Requiere acción', headline: first.title, sub: first.detail, findings };
  }
  if (worst === 'warning') {
    return {
      tone: 'warning',
      kicker: 'Atención',
      headline: down ? `${down} de ${probes.length} servidores no responden` : 'Nexo GSS responde, pero hay avisos',
      sub: inUse?.ok ? brandText('El servidor que usa SynerLink sí responde.') : 'Revise los hallazgos.',
      findings,
    };
  }
  return {
    tone: 'ok',
    kicker: 'Todo en orden',
    headline: probes.length === 1 ? 'Nexo GSS responde con normalidad' : `Los ${probes.length} servidores de Nexo GSS responden`,
    sub: 'Nadie entra sin permiso (token) y Nexo solo lee: no cambia nada en SAP.',
    findings,
  };
}
