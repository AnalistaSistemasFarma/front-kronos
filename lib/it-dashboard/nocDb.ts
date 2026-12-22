import { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';
import { cleanLabel } from './aggregate';
import { isExcludedCompany } from './constants';
import { isValidHost, withRegisteredExpiry, type NocKind, type NocResult, type NocTargetInput } from './noc';
import { diagnoseTarget, hostOf, runCheck, type DiagnosticResult } from './nocChecks';
import { registeredPort } from './nocPorts';
import { openNocCase } from './nocCase';
import { sendNocAlerts, type NocAlert } from './nocAlerts';

/** Tables it_noc_target and it_noc_check (prisma/manual/2026-12-01-it-dashboard-noc.sql). */

const isoDay = (v: Date | string | null | undefined) => (v ? new Date(v).toISOString().slice(0, 10) : '');
/** Empty date as text + NULLIF: a JS null travels as INT and cannot go into a date column. */
const sqlDate = (v: string) => Prisma.sql`TRY_CONVERT(date, NULLIF(${v}, N''))`;

export interface NocTarget {
  id: number;
  companyId: number;
  kind: NocKind;
  name: string;
  target: string;
  source: string;
  status: string;
  latencyMs: number | null;
  detail: string;
  checkedAt: string | null;
  uptime24h: number | null;
  /** Last help-desk case opened because the service was down. */
  caseId: number | null;
  /** Free notes of the service (2026-12-03). */
  notes: string;
  /** Expiration date typed by hand, yyyy-mm-dd or '' (2026-12-22). */
  expiresOn: string;
}

type Row = {
  id: number;
  companyId: number;
  kind: string;
  name: string;
  target: string;
  source: string;
  status: string | null;
  latencyMs: number | null;
  detail: string | null;
  checkedAt: Date | null;
  up24: number | null;
  total24: number | null;
  caseId: number | null;
  notes: string | null;
  expiresOn: Date | null;
};

export async function listNocTargets(companyId: number): Promise<NocTarget[]> {
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT t.id, t.id_company AS companyId, t.kind, t.name, t.target, t.source,
           l.status, l.latency_ms AS latencyMs, l.detail, l.checked_at AS checkedAt,
           h.up24, h.total24, t.id_case AS caseId, t.notes, t.expires_on AS expiresOn
    FROM it_noc_target t
    OUTER APPLY (SELECT TOP 1 c.status, c.latency_ms, c.detail, c.checked_at FROM it_noc_check c
                 WHERE c.id_target = t.id ORDER BY c.checked_at DESC) l
    OUTER APPLY (SELECT SUM(CASE WHEN c.status IN (N'green', N'yellow') THEN 1 ELSE 0 END) AS up24, COUNT(*) AS total24
                 FROM it_noc_check c WHERE c.id_target = t.id AND c.checked_at >= DATEADD(hour, -24, SYSUTCDATETIME())) h
    WHERE t.id_company = ${companyId} AND t.active = 1
    ORDER BY t.kind, t.name
  `;
  return rows.map((r) => ({
    id: Number(r.id),
    companyId: Number(r.companyId),
    kind: r.kind as NocKind,
    name: r.name,
    target: r.target,
    source: r.source,
    status: r.status ?? 'unknown',
    latencyMs: r.latencyMs == null ? null : Number(r.latencyMs),
    detail: r.detail ?? 'Aún sin revisar',
    checkedAt: r.checkedAt ? new Date(r.checkedAt).toISOString() : null,
    uptime24h: r.total24 ? Math.round((Number(r.up24) / Number(r.total24)) * 1000) / 10 : null,
    caseId: r.caseId == null ? null : Number(r.caseId),
    notes: r.notes ?? '',
    expiresOn: isoDay(r.expiresOn),
  }));
}

export interface NocOverviewItem {
  id: number;
  companyId: number;
  company: string;
  kind: NocKind;
  name: string;
  status: string;
  detail: string;
  checkedAt: string | null;
}

/**
 * Main panel (2026-12-01): last status of every monitored service, of one
 * company or of all allowed companies. Excluded companies are left out.
 */
export async function nocOverview(companyId: number | null): Promise<NocOverviewItem[]> {
  const where = companyId == null ? Prisma.sql`t.active = 1` : Prisma.sql`t.active = 1 AND t.id_company = ${companyId}`;
  const rows = await prisma.$queryRaw<
    Array<{ id: number; companyId: number; company: string | null; kind: string; name: string; status: string | null; detail: string | null; checkedAt: Date | null }>
  >(Prisma.sql`
    SELECT t.id, t.id_company AS companyId, c.company, t.kind, t.name, l.status, l.detail, l.checked_at AS checkedAt
    FROM it_noc_target t
    LEFT JOIN company c ON c.id_company = t.id_company
    OUTER APPLY (SELECT TOP 1 x.status, x.detail, x.checked_at FROM it_noc_check x
                 WHERE x.id_target = t.id ORDER BY x.checked_at DESC) l
    WHERE ${where}
    ORDER BY c.company, t.name
  `);
  return rows
    .filter((r) => !isExcludedCompany(r.company))
    .map((r) => ({
      id: Number(r.id),
      companyId: Number(r.companyId),
      company: cleanLabel(r.company, `Empresa ${r.companyId}`),
      kind: r.kind as NocKind,
      name: r.name,
      status: r.status ?? 'unknown',
      detail: r.detail ?? 'Aún sin revisar',
      checkedAt: r.checkedAt ? new Date(r.checkedAt).toISOString() : null,
    }));
}

export async function createNocTarget(companyId: number, v: NocTargetInput, source: string, user: string): Promise<void> {
  await prisma.$executeRaw`
    IF NOT EXISTS (SELECT 1 FROM it_noc_target WHERE id_company = ${companyId} AND kind = ${v.kind} AND target = ${v.target} AND active = 1)
      INSERT INTO it_noc_target (id_company, kind, name, target, source, active, created_at, created_by, notes, expires_on)
      VALUES (${companyId}, ${v.kind}, ${v.name}, ${v.target}, ${source}, 1, SYSUTCDATETIME(), ${user}, ${v.notes || null}, ${sqlDate(v.expiresOn)})
  `;
}

/**
 * Edits a registered service (2026-12-03). Changing the kind or the address
 * starts a new history: old checks and the open case link are kept but the
 * next check decides the status. Returns false when not found or duplicated.
 */
export async function updateNocTarget(companyId: number, id: number, v: NocTargetInput): Promise<'ok' | 'not-found' | 'duplicate'> {
  const dup = await prisma.$queryRaw<Array<{ id: number }>>`
    SELECT TOP 1 id FROM it_noc_target
    WHERE id_company = ${companyId} AND kind = ${v.kind} AND target = ${v.target} AND active = 1 AND id <> ${id}
  `;
  if (dup.length) return 'duplicate';
  const n = await prisma.$executeRaw`
    UPDATE it_noc_target SET kind = ${v.kind}, name = ${v.name}, target = ${v.target}, notes = ${v.notes || null},
      expires_on = ${sqlDate(v.expiresOn)}
    WHERE id = ${id} AND id_company = ${companyId} AND active = 1
  `;
  return n > 0 ? 'ok' : 'not-found';
}

export async function deleteNocTarget(companyId: number, id: number): Promise<boolean> {
  return (await prisma.$executeRaw`UPDATE it_noc_target SET active = 0 WHERE id = ${id} AND id_company = ${companyId} AND active = 1`) > 0;
}

export async function nocHistory(companyId: number, id: number) {
  const rows = await prisma.$queryRaw<Array<{ status: string; latencyMs: number | null; detail: string | null; checkedAt: Date }>>`
    SELECT TOP 100 c.status, c.latency_ms AS latencyMs, c.detail, c.checked_at AS checkedAt
    FROM it_noc_check c JOIN it_noc_target t ON t.id = c.id_target
    WHERE c.id_target = ${id} AND t.id_company = ${companyId}
    ORDER BY c.checked_at DESC
  `;
  return rows.map((r) => ({
    status: r.status,
    latencyMs: r.latencyMs == null ? null : Number(r.latencyMs),
    detail: r.detail ?? '',
    checkedAt: new Date(r.checkedAt).toISOString(),
  }));
}

/**
 * «Validar servicio»: ping + traceroute of one service of the company, and optionally its ports:
 * those of every service of the company on the same address. Null when it does not exist.
 */
export async function diagnoseNocTarget(companyId: number, id: number, withPorts = false): Promise<DiagnosticResult | null> {
  const rows = await prisma.$queryRaw<Array<{ kind: string; target: string }>>`
    SELECT kind, target FROM it_noc_target WHERE id = ${id} AND id_company = ${companyId} AND active = 1
  `;
  if (!rows[0]) return null;
  const kind = rows[0].kind as NocKind;
  const target = rows[0].target;
  if (!withPorts) return diagnoseTarget(kind, target);
  const host = hostOf(kind, target).toLowerCase();
  const siblings = await prisma.$queryRaw<Array<{ kind: string; target: string }>>`
    SELECT kind, target FROM it_noc_target WHERE id_company = ${companyId} AND active = 1
  `;
  const ports = siblings
    .filter((s) => hostOf(s.kind as NocKind, s.target).toLowerCase() === host)
    .map((s) => registeredPort(s.kind as NocKind, s.target))
    .filter((p): p is number => p != null);
  return diagnoseTarget(kind, target, ports);
}

async function saveCheck(targetId: number, r: NocResult): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO it_noc_check (id_target, checked_at, status, latency_ms, detail)
    VALUES (${targetId}, SYSUTCDATETIME(), ${r.status}, ${r.latencyMs}, ${r.detail.slice(0, 300)})
  `;
}

/** Runs the checks of one company (or of all when companyId is null), a few at a time. */
export async function runNocChecks(companyId: number | null): Promise<{ checked: number; red: number; yellow: number; cases: number }> {
  type T = { id: number; kind: string; target: string; name: string; company: string | null; prev: string | null; expiresOn: Date | null };
  const scope = companyId == null ? Prisma.sql`t.active = 1` : Prisma.sql`t.active = 1 AND t.id_company = ${companyId}`;
  const targets = await prisma.$queryRaw<T[]>(Prisma.sql`
    SELECT t.id, t.kind, t.target, t.name, c.company, l.status AS prev, t.expires_on AS expiresOn
    FROM it_noc_target t
    LEFT JOIN company c ON c.id_company = t.id_company
    OUTER APPLY (SELECT TOP 1 x.status FROM it_noc_check x WHERE x.id_target = t.id ORDER BY x.checked_at DESC) l
    WHERE ${scope}`);
  let red = 0;
  let yellow = 0;
  let cases = 0;
  const alerts: NocAlert[] = [];
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  for (let i = 0; i < targets.length; i += 8) {
    const batch = targets.slice(i, i + 8);
    const results = await Promise.all(batch.map(async (t) => withRegisteredExpiry(await runCheck(t.kind as NocKind, t.target), isoDay(t.expiresOn), today)));
    for (let j = 0; j < batch.length; j++) {
      await saveCheck(Number(batch[j].id), results[j]);
      const t = batch[j];
      const base = { company: cleanLabel(t.company, 'Empresa'), name: t.name, kind: t.kind, target: t.target, detail: results[j].detail, at: new Date() };
      if (results[j].status === 'red') {
        red++;
        // Down → help-desk case (one per outage). A failure here must not stop the checks.
        let caseId: number | null = null;
        try {
          caseId = await openNocCase(Number(t.id), { ...t, detail: results[j].detail });
          if (caseId) cases++;
        } catch (err) {
          console.error('[it-dashboard/noc] could not open the case:', err);
        }
        // Alert only when it just went down (not every 5 minutes).
        if (t.prev !== 'red') alerts.push({ ...base, event: 'down', caseId });
      } else if (t.prev === 'red') {
        alerts.push({ ...base, event: 'restored', caseId: null });
      }
      if (results[j].status === 'yellow') yellow++;
    }
  }
  if (alerts.length) {
    try {
      await sendNocAlerts(alerts);
    } catch (err) {
      console.error('[it-dashboard/noc] alerts failed:', err);
    }
  }
  // History is kept for 30 days.
  await prisma.$executeRaw`DELETE FROM it_noc_check WHERE checked_at < DATEADD(day, -30, SYSUTCDATETIME())`;
  return { checked: targets.length, red, yellow, cases };
}

/**
 * Suggested services from what is already registered for the company:
 * server IPs (network data), internet public IPs and certificates / domains.
 */
export async function importNocTargets(companyId: number, user: string): Promise<number> {
  const [servers, internet, software] = await Promise.all([
    prisma.$queryRaw<Array<{ name: string | null; ip: string | null; host: string | null }>>`
      SELECT a.name, n.ip_address AS ip, n.hostname AS host
      FROM asset_server_network n JOIN assets a ON a.id = n.id_asset
      WHERE a.id_company_asset = ${companyId}
    `,
    prisma.$queryRaw<Array<{ label: string | null; provider: string | null; ip: string | null; secondary: string | null }>>`
      SELECT label, provider, public_ip AS ip, secondary_ips AS secondary FROM company_internet WHERE id_company = ${companyId}
    `,
    prisma.$queryRaw<Array<{ kind: string; description: string; expiresOn: Date | null }>>`
      SELECT kind, description, expiration_date AS expiresOn FROM it_software WHERE id_company = ${companyId} AND kind IN (N'certificado', N'dominio')
    `,
  ]);
  const wanted: NocTargetInput[] = [];
  for (const s of servers) {
    const host = (s.ip || s.host || '').trim();
    if (isValidHost(host)) wanted.push({ kind: 'ping', name: `Servidor ${s.name ?? host}`.trim(), target: host, notes: '', expiresOn: '' });
  }
  for (const i of internet) {
    const name = i.label || i.provider || 'Internet';
    for (const ip of [i.ip, ...(i.secondary ?? '').split(',')].map((v) => (v ?? '').trim()).filter(Boolean)) {
      if (isValidHost(ip)) wanted.push({ kind: 'ping', name: `Internet ${name} (${ip})`, target: ip, notes: '', expiresOn: '' });
    }
  }
  for (const s of software) {
    // First word of the description that looks like a domain («SSL *.gsslatam.com» → gsslatam.com).
    const host =
      s.description
        .split(/\s+/)
        .map((w) => w.replace(/^\*\./, '').replace(/^https?:\/\//i, '').split('/')[0].toLowerCase())
        .find((w) => w.includes('.') && isValidHost(w) && /[a-z]/.test(w)) ?? '';
    if (isValidHost(host)) wanted.push({ kind: 'cert', name: `${s.kind === 'dominio' ? 'Dominio' : 'Certificado'} ${host}`, target: host, notes: '', expiresOn: isoDay(s.expiresOn) });
  }
  for (const w of wanted) await createNocTarget(companyId, w, 'importado', user);
  return wanted.length;
}
