/**
 * Estado de la API SAP (2026-11-27) — funciones PURAS: sin red, sin base y sin `server-only`.
 * Las usan la ruta /api/api-sap-status (servidor) y sus pruebas.
 *
 * Servidores a vigilar, en `SAP_API_SERVERS` (opcional):
 *   SAP_API_SERVERS="Pruebas|https://api-pruebas.ejemplo;Producción|https://api-prod.ejemplo"
 * Sin esa variable se vigila solo `SAP_API_URL` (el servidor que SynerLink usa de verdad).
 * Solo se ve el estado: desde aquí no se cambia nada de la API.
 */

/** URL de la subpágina «Qué es y estado» (subproceso propio, ver prisma/manual/2026-11-27-api-sap-acerca-*.sql). */
export const API_SAP_INFO_URL = '/process/api-sap/acerca';

export type ApiSapServer = {
  id: string;
  label: string;
  url: string;
  /** Es el `SAP_API_URL`: el servidor al que SynerLink le pide los datos hoy. */
  inUse: boolean;
};

export type ApiSapSource = 'service-layer' | 'espejo';

export type ServerProbe = {
  id: string;
  label: string;
  host: string;
  inUse: boolean;
  /** /health respondió 200 con {"ok":true}. */
  ok: boolean;
  status: number | null;
  latencyMs: number | null;
  source: ApiSapSource | null;
  /**
   * Una consulta SIN token: 401 = protegida (bien); 403 = la IP de SynerLink no está en
   * ALLOWED_IPS (también protegida); otro código = la API no exige token (grave). null = no se pudo probar.
   */
  guardStatus: number | null;
  error: string | null;
  checkedAt: string;
};

export type Tone = 'ok' | 'warning' | 'critical' | 'info' | 'idle';

export type Finding = { id: string; title: string; detail: string; tone: Tone };

export type Verdict = { tone: Tone; kicker: string; headline: string; sub: string; findings: Finding[] };

/** Más de esto en /health ya se nota en el portal. */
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
  if (parsed.username || parsed.password) return null; // nunca credenciales en la URL
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

/** Lee `SAP_API_SERVERS` (y `SAP_API_URL`). Ignora entradas mal escritas en lugar de fallar. */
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
    out.unshift({ id: 's0', label: 'Servidor que usa SynerLink', url: current, inUse: true });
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

/** /health → fuente de datos. Versiones viejas de la API no la informan (null). */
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
  'service-layer': 'Service Layer',
  espejo: 'Espejo SQL',
};

/** Resumen en una frase y hallazgos, del peor al mejor. */
export function verdictOf(probes: ServerProbe[]): Verdict {
  if (probes.length === 0) {
    return {
      tone: 'idle',
      kicker: 'Sin configurar',
      headline: 'No hay servidores de la API SAP para vigilar',
      sub: 'Configure SAP_API_URL (y si quiere SAP_API_SERVERS) en el servidor de SynerLink.',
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
        title: `${where} responde sin token`,
        detail: `Una consulta sin token dio ${p.guardStatus}. Debe dar 401. Detenga el servicio y avise a Desarrollo.`,
        tone: 'critical',
      });
    }
    if (p.latencyMs != null && p.latencyMs > SLOW_MS) {
      findings.push({
        id: `${p.id}-slow`,
        title: `${where} está lenta`,
        detail: `/health tardó ${Math.round(p.latencyMs)} ms (lo normal es menos de ${SLOW_MS} ms).`,
        tone: 'warning',
      });
    }
    if (p.guardStatus === 403) {
      findings.push({
        id: `${p.id}-ip`,
        title: `${where} no deja entrar a SynerLink`,
        detail: 'La API respondió 403: la IP de SynerLink no está en ALLOWED_IPS. Los datos siguen protegidos.',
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
          prot ? 'exige token' : null,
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
      headline: down ? `${down} de ${probes.length} servidores no responden` : 'La API responde, pero hay avisos',
      sub: inUse?.ok ? 'El servidor que usa SynerLink sí responde.' : 'Revise los hallazgos.',
      findings,
    };
  }
  return {
    tone: 'ok',
    kicker: 'Todo en orden',
    headline: probes.length === 1 ? 'La API SAP responde con normalidad' : `Los ${probes.length} servidores de la API SAP responden`,
    sub: 'Cada consulta exige token y la API solo lee.',
    findings,
  };
}
