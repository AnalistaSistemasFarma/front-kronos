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

export function runCheck(kind: NocKind, target: string): Promise<NocResult> {
  if (kind === 'ping') return checkPing(target);
  if (kind === 'http') return checkHttp(target);
  return checkCert(target);
}
