import { execFile } from 'node:child_process';
import tls from 'node:tls';
import { certStatus, httpStatus, isValidHost, parseCertTarget, pingStatus, servedCertStatus, type NocKind, type NocResult } from './noc';
import {
  currentOs,
  decodeConsole,
  parsePing,
  parseTrace,
  pingCommand,
  quickPingArgs,
  readQuickPing,
  traceCommand,
  type NocOs,
} from './nocPlatform';

import { checkPorts, describePorts } from './nocPorts';
import { brandText } from '../brand/config';

export { parsePing, parseTrace } from './nocPlatform';

/**
 * Network checks of the NOC, run on the SynerLink server (Windows in
 * production, Linux in PRUEBAS: see nocPlatform.ts). Hosts are validated
 * again here (isValidHost) before any command or socket is opened.
 */

const TIMEOUT_MS = 5000;

function run(os: NocOs, cmd: string, args: string[], timeoutMs: number): Promise<{ out: string; missing: boolean }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 256 * 1024, encoding: 'buffer', windowsHide: true }, (err, stdout, stderr) => {
      const e = err as NodeJS.ErrnoException | null;
      const out = `${decodeConsole(stdout ?? Buffer.alloc(0), os)}${stderr?.length ? `\n${decodeConsole(stderr, os)}` : ''}`.trim();
      resolve({ out, missing: e?.code === 'ENOENT' });
    });
  });
}

/** One ICMP echo with the system «ping»; a real reply has «TTL». */
export async function checkPing(host: string, os: NocOs = currentOs()): Promise<NocResult> {
  if (!isValidHost(host)) return { status: 'red', latencyMs: null, detail: 'Host no válido' };
  const r = await run(os, 'ping', quickPingArgs(os, host), TIMEOUT_MS);
  return pingStatus(r.missing ? null : readQuickPing(r.out));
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

/** A distinguished-name field can come as a list; the first value is enough here. */
const firstName = (v: string | string[] | undefined) => String((Array.isArray(v) ? v[0] : v) ?? '').slice(0, 80);

/** Reads the certificate served on «host» (port 443) or «host:port» (expired certificates are read too). */
export function checkCert(target: string): Promise<NocResult> {
  const parsed = parseCertTarget(target);
  if (!parsed) return Promise.resolve(certStatus(null, new Date(), 'host no válido'));
  const { host, port } = parsed;
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: NocResult) => {
      if (done) return;
      done = true;
      resolve(r);
    };
    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: false, timeout: TIMEOUT_MS }, () => {
      const cert = socket.getPeerCertificate();
      const ip = socket.remoteAddress ?? '';
      socket.end();
      const served = Boolean(cert?.valid_to);
      finish(
        servedCertStatus(
          {
            validTo: served ? new Date(cert.valid_to) : null,
            matchesHost: served && tls.checkServerIdentity(host, cert) === undefined,
            commonName: firstName(cert?.subject?.CN),
            issuer: firstName(cert?.issuer?.CN) || firstName(cert?.issuer?.O),
            ip,
          },
          new Date()
        )
      );
    });
    socket.on('timeout', () => {
      socket.destroy();
      finish(certStatus(null, new Date(), 'tiempo agotado'));
    });
    socket.on('error', () => finish(certStatus(null, new Date(), 'no se pudo conectar')));
  });
}

/* ------------------------------------------------------------------ */
/* «Validar servicio»: only ping, then only tracert, to the registered  */
/* address (2026-12-03, Cristian Baldion).                             */
/* ------------------------------------------------------------------ */

export interface DiagnosticStep {
  /** Command as shown in the console, e.g. «ping -n 4 192.168.10.3». */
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

/** Host of a target: the hostname of a URL, the host of «host:port», or the value itself. */
export function hostOf(kind: NocKind, target: string): string {
  if (kind === 'cert') return parseCertTarget(target)?.host ?? '';
  if (kind !== 'http') return target;
  try {
    return new URL(target).hostname;
  } catch {
    return '';
  }
}

export async function diagnoseHost(host: string, os: NocOs = currentOs()): Promise<DiagnosticResult> {
  const ranAt = new Date().toISOString();
  if (!isValidHost(host)) {
    return { host, ok: false, verdict: 'La dirección registrada no es válida.', steps: [], ranAt };
  }
  const steps: DiagnosticStep[] = [];

  const pc = pingCommand(os, host);
  const ping = await run(os, pc.cmd, pc.args, 20_000);
  const p = parsePing(ping.out);
  const pingOk = !ping.missing && p.received > 0;
  steps.push({
    command: `${pc.cmd} ${pc.args.join(' ')}`,
    output: ping.missing ? 'El comando ping no está disponible en el servidor.' : ping.out || '(sin salida)',
    ok: pingOk,
    summary: ping.missing
      ? 'No se pudo ejecutar ping en el servidor.'
      : p.received === 0
        ? `Sin respuesta: 0 de ${p.sent} paquetes.`
        : `${p.received} de ${p.sent} paquetes respondieron${p.avgMs != null ? `, promedio ${p.avgMs} ms` : ''}${p.received < p.sent ? ' (hay pérdida)' : ''}.`,
  });

  const tc = traceCommand(os, host);
  const trace = await run(os, tc.cmd, tc.args, 75_000);
  const t = parseTrace(trace.out, host);
  const traceOk = !trace.missing && t.reached;
  steps.push({
    command: `${tc.cmd} ${tc.args.join(' ')}`,
    output: trace.missing ? `El comando ${tc.cmd} no está disponible en el servidor.` : trace.out || '(sin salida)',
    ok: traceOk,
    summary: trace.missing
      ? `No se pudo trazar la ruta: falta ${tc.cmd} en el servidor.`
      : t.reached
        ? `La ruta llega al destino en ${t.hops} saltos.`
        : t.answered === 0
          ? 'Ningún salto respondió: el servidor no tiene ruta hacia esa red o un firewall la bloquea.'
          : `La ruta se corta después de ${t.lastIp} (salto ${t.answered} con respuesta).`,
  });

  let verdict: string;
  if (pingOk && p.received === p.sent) verdict = 'Todo correcto: responde al ping y la ruta está bien.';
  else if (pingOk) verdict = 'Responde, pero con pérdida de paquetes: revise la conexión o el canal.';
  else if (traceOk) verdict = 'La ruta llega al destino pero no responde al ping: es probable que un firewall bloquee el ping.';
  else if (!trace.missing && t.answered === 0) {
    verdict = brandText('Falla: el servidor de SynerLink no alcanza esa red. Revise la VPN o la ruta hacia la sede, o si el equipo está en una red interna sin acceso.');
  } else if (!trace.missing && t.lastIp) {
    verdict = `Falla: la ruta llega hasta ${t.lastIp} y se corta ahí. El equipo puede estar apagado, sin red, o un firewall bloquea el ping.`;
  } else verdict = 'Falla: no responde al ping.';

  return { host, ok: pingOk, verdict, steps, ranAt };
}

/**
 * «Validar servicio» of a monitored service: ping and tracert to the registered address and,
 * when a list of registered ports is given, also its ports (2026-12-22). An open registered
 * port proves the service is up even when a firewall blocks ping.
 */
export async function diagnoseTarget(kind: NocKind, target: string, registeredPorts: number[] | null = null): Promise<DiagnosticResult> {
  const host = hostOf(kind, target);
  if (registeredPorts == null || !isValidHost(host)) return diagnoseHost(host);
  const [base, ports] = await Promise.all([diagnoseHost(host), checkPorts(host, registeredPorts)]);
  const d = describePorts(ports);
  const steps = [...base.steps, { command: `puertos ${host}`, ...d }];
  if (!d.ok) return { ...base, ok: false, verdict: `Falla en puertos: ${d.summary} Ping y ruta: ${base.verdict}`, steps };
  if (!base.ok && registeredPorts.length) {
    return { ...base, ok: true, verdict: `Los puertos registrados están abiertos, aunque no responde al ping (puede estar bloqueado). ${d.summary}`, steps };
  }
  return { ...base, verdict: `${base.verdict} ${d.summary}`, steps };
}

export function runCheck(kind: NocKind, target: string): Promise<NocResult> {
  if (kind === 'ping') return checkPing(target);
  if (kind === 'http') return checkHttp(target);
  return checkCert(target);
}
