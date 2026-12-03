import { execFile } from 'node:child_process';
import tls from 'node:tls';
import { certStatus, httpStatus, isValidHost, pingStatus, type NocKind, type NocResult } from './noc';

/**
 * Network checks of the NOC, run on the SynerLink server. Hosts are validated
 * again here (isValidHost) before any command or socket is opened.
 */

const TIMEOUT_MS = 5000;

/** One ICMP echo with the system «ping» (Linux syntax); latency from «time=… ms». */
export function checkPing(host: string): Promise<NocResult> {
  if (!isValidHost(host)) return Promise.resolve({ status: 'red', latencyMs: null, detail: 'Host no válido' });
  return new Promise((resolve) => {
    execFile('ping', ['-c', '1', '-W', '2', host], { timeout: TIMEOUT_MS }, (err, stdout) => {
      const m = /time[=<]([\d.]+)\s*ms/.exec(String(stdout ?? ''));
      if (err || !m) return resolve(pingStatus(null));
      resolve(pingStatus(Math.round(Number(m[1]))));
    });
  });
}

export async function checkHttp(url: string): Promise<NocResult> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: controller.signal, cache: 'no-store' });
    return httpStatus(res.status, Date.now() - started);
  } catch (err) {
    const msg = err instanceof Error && err.name === 'AbortError' ? 'tiempo agotado' : 'no se pudo conectar';
    return httpStatus(null, null, msg);
  } finally {
    clearTimeout(timer);
  }
}

/** Reads the certificate served on host:443 (expired certificates are read too). */
export function checkCert(host: string): Promise<NocResult> {
  if (!isValidHost(host)) return Promise.resolve(certStatus(null, new Date(), 'host no válido'));
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: NocResult) => {
      if (done) return;
      done = true;
      resolve(r);
    };
    const socket = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: false, timeout: TIMEOUT_MS }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      finish(certStatus(cert?.valid_to ? new Date(cert.valid_to) : null, new Date(), cert?.valid_to ? undefined : 'sin certificado'));
    });
    socket.on('timeout', () => {
      socket.destroy();
      finish(certStatus(null, new Date(), 'tiempo agotado'));
    });
    socket.on('error', () => finish(certStatus(null, new Date(), 'no se pudo conectar')));
  });
}

/* ------------------------------------------------------------------ */
/* «Validar servicio» (2026-12-01): ping + traceroute with the output   */
/* ------------------------------------------------------------------ */

export interface DiagnosticStep {
  /** Command as shown in the console, e.g. «ping -c 4 192.168.10.3». */
  command: string;
  output: string;
  ok: boolean;
  summary: string;
}

export interface DiagnosticResult {
  host: string;
  ok: boolean;
  verdict: string;
  steps: DiagnosticStep[];
  ranAt: string;
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number | null; out: string; missing: boolean }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 256 * 1024 }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { code?: string | number }) | null;
      const missing = e?.code === 'ENOENT';
      const out = `${String(stdout ?? '')}${stderr ? `\n${String(stderr)}` : ''}`.trim();
      resolve({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out, missing });
    });
  });
}

/** Host of a target: the hostname of a URL, or the value itself. */
export function hostOf(kind: NocKind, target: string): string {
  if (kind !== 'http') return target;
  try {
    return new URL(target).hostname;
  } catch {
    return '';
  }
}

// eslint-disable-next-line security/detect-unsafe-regex -- bounded repetitions, no nested unbounded quantifier
const IPV4_IN_LINE = /(\d{1,3}(?:\.\d{1,3}){3})/;

/** Reads the ping output: packets received and average time. */
export function parsePing(out: string): { sent: number; received: number; avgMs: number | null } {
  const m = /(\d+) packets transmitted, (\d+) (?:packets )?received/.exec(out);
  const avg = /= [\d.]+\/([\d.]+)\//.exec(out);
  return { sent: m ? Number(m[1]) : 0, received: m ? Number(m[2]) : 0, avgMs: avg ? Math.round(Number(avg[1])) : null };
}

/** Reads the traceroute output: hops that answered and whether the last one is the host. */
export function parseTrace(out: string, host: string): { hops: number; answered: number; reached: boolean; lastIp: string | null } {
  const lines = out.split('\n').filter((l) => /^\s*\d+[\s:?]/.test(l));
  let lastIp: string | null = null;
  let answered = 0;
  for (const l of lines) {
    const ip = IPV4_IN_LINE.exec(l.replace(/^\s*\d+:?\s*/, ''));
    if (ip) {
      answered++;
      lastIp = ip[1];
    }
  }
  return { hops: lines.length, answered, reached: lastIp != null && lastIp === host, lastIp };
}

/**
 * Runs 4 pings and a traceroute (tracepath when traceroute is not installed)
 * from the SynerLink server to the host, and explains the result.
 */
export async function diagnoseHost(host: string): Promise<DiagnosticResult> {
  const ranAt = new Date().toISOString();
  if (!isValidHost(host)) {
    return { host, ok: false, verdict: 'La dirección registrada no es válida.', steps: [], ranAt };
  }
  const steps: DiagnosticStep[] = [];

  const ping = await run('ping', ['-c', '4', '-W', '2', host], 15_000);
  const p = parsePing(ping.out);
  const pingOk = !ping.missing && p.received > 0;
  steps.push({
    command: `ping -c 4 ${host}`,
    output: ping.missing ? 'El comando ping no está disponible en el servidor.' : ping.out || '(sin salida)',
    ok: pingOk,
    summary: ping.missing
      ? 'No se pudo ejecutar ping en el servidor.'
      : p.received === 0
        ? `Sin respuesta: 0 de ${p.sent || 4} paquetes.`
        : `${p.received} de ${p.sent} paquetes respondieron${p.avgMs != null ? `, promedio ${p.avgMs} ms` : ''}${p.received < p.sent ? ' (hay pérdida)' : ''}.`,
  });

  let trace = await run('traceroute', ['-n', '-w', '2', '-q', '1', '-m', '15', host], 45_000);
  let traceCmd = `traceroute -n -m 15 ${host}`;
  if (trace.missing) {
    trace = await run('tracepath', ['-n', '-m', '15', host], 45_000);
    traceCmd = `tracepath -n -m 15 ${host}`;
  }
  const t = parseTrace(trace.out, host);
  const traceOk = !trace.missing && (t.reached || pingOk);
  steps.push({
    command: traceCmd,
    output: trace.missing ? 'Ni traceroute ni tracepath están instalados en el servidor.' : trace.out || '(sin salida)',
    ok: traceOk,
    summary: trace.missing
      ? 'No se pudo trazar la ruta: falta traceroute en el servidor.'
      : t.reached
        ? `La ruta llega al destino en ${t.hops} saltos.`
        : t.answered === 0
          ? 'Ningún salto respondió: el servidor no tiene ruta hacia esa red o un firewall la bloquea.'
          : `La ruta se corta después de ${t.lastIp} (salto ${t.answered} con respuesta).`,
  });

  let verdict: string;
  if (pingOk && p.received === p.sent) verdict = 'Todo correcto: el servicio responde y la ruta está bien.';
  else if (pingOk) verdict = 'El servicio responde, pero con pérdida de paquetes: revise la conexión o el canal.';
  else if (!trace.missing && t.answered === 0) {
    verdict = 'Falla: el servidor de SynerLink no alcanza esa red. Revise la VPN o la ruta hacia la sede, o si el equipo está en una red interna sin acceso.';
  } else if (!trace.missing && t.lastIp) {
    verdict = `Falla: la ruta llega hasta ${t.lastIp} y se corta ahí. El equipo puede estar apagado, sin red, o un firewall bloquea el ping.`;
  } else verdict = 'Falla: el servicio no responde al ping.';

  return { host, ok: pingOk, verdict, steps, ranAt };
}

/** Diagnostic of a monitored service: ping + traceroute, plus the web or certificate check when it applies. */
export async function diagnoseTarget(kind: NocKind, target: string): Promise<DiagnosticResult> {
  const result = await diagnoseHost(hostOf(kind, target));
  if (kind === 'ping') return result;
  const check = await runCheck(kind, target);
  const ok = check.status !== 'red';
  result.steps.push({
    command: kind === 'http' ? `GET ${target}` : `openssl s_client -connect ${result.host}:443`,
    output: check.detail,
    ok,
    summary: check.detail,
  });
  if (!ok) {
    result.ok = false;
    result.verdict = `${result.verdict} ${kind === 'http' ? 'La página' : 'El certificado'}: ${check.detail}.`;
  } else if (result.ok) {
    result.verdict = `Todo correcto: responde, la ruta está bien y ${kind === 'http' ? 'la página carga' : 'el certificado está vigente'}.`;
  } else {
    result.ok = true;
    result.verdict = `${kind === 'http' ? 'La página carga' : 'El certificado está vigente'}, aunque el equipo no responde al ping (común cuando un firewall lo bloquea).`;
  }
  return result;
}

export function runCheck(kind: NocKind, target: string): Promise<NocResult> {
  if (kind === 'ping') return checkPing(target);
  if (kind === 'http') return checkHttp(target);
  return checkCert(target);
}
