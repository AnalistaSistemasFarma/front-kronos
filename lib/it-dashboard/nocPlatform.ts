/**
 * Ping and traceroute differ between the SynerLink servers (2026-12-03):
 * production runs on Windows (ping -n / tracert, Spanish output in the OEM
 * code page 850), PRUEBAS on Linux (ping -c / traceroute). Pure helpers.
 */

export type NocOs = 'windows' | 'linux';

export const currentOs = (platform: string = process.platform): NocOs => (platform === 'win32' ? 'windows' : 'linux');

/** Arguments of one quick ping for the periodic check. */
export function quickPingArgs(os: NocOs, host: string): string[] {
  return os === 'windows' ? ['-n', '1', '-w', '2000', host] : ['-c', '1', '-W', '2', host];
}

/** «Validar servicio»: 4 pings. */
export function pingCommand(os: NocOs, host: string): { cmd: string; args: string[] } {
  return os === 'windows' ? { cmd: 'ping', args: ['-n', '4', '-w', '2000', host] } : { cmd: 'ping', args: ['-c', '4', '-W', '2', host] };
}

/** «Validar servicio»: route to the host, at most 15 hops, no name lookups. */
export function traceCommand(os: NocOs, host: string): { cmd: string; args: string[] } {
  return os === 'windows'
    ? { cmd: 'tracert', args: ['-d', '-h', '15', '-w', '1000', host] }
    : { cmd: 'traceroute', args: ['-n', '-w', '2', '-q', '1', '-m', '15', host] };
}

const CP850: Record<number, string> = {
  0x81: 'ü', 0x82: 'é', 0x90: 'É', 0xa0: 'á', 0xa1: 'í', 0xa2: 'ó', 0xa3: 'ú', 0xa4: 'ñ', 0xa5: 'Ñ', 0xa8: '¿', 0xad: '¡',
  0xb5: 'Á', 0xd6: 'Í', 0xe0: 'Ó', 0xe9: 'Ú',
};

/** Decodes Windows console output (code page 850) so «opción» does not show as «opci�n». */
export function decodeConsole(buf: Buffer | string, os: NocOs): string {
  if (typeof buf === 'string') return buf;
  if (os !== 'windows') return buf.toString('utf8');
  let s = '';
  for (const b of buf) s += b < 0x80 ? String.fromCharCode(b) : (CP850[b] ?? '?');
  return s.replace(/\r/g, '');
}

/** Latency (ms) of a ping reply line: «time=12 ms», «tiempo=12ms», «tiempo<1m». */
// eslint-disable-next-line security/detect-unsafe-regex -- bounded, linear
const TIME = /(?:time|tiempo)\s*[=<]\s*([\d.]+)\s*m/i;

/** Quick ping result: latency in ms, or null when there was no real reply. */
export function readQuickPing(out: string): number | null {
  const reply = out.split('\n').find((l) => /ttl[=\s]/i.test(l) && TIME.test(l));
  if (!reply) return null;
  return Math.max(0, Math.round(Number(TIME.exec(reply)![1])));
}

/**
 * 4-ping result for Linux and Windows (English or Spanish). On Windows only
 * lines with «TTL=» count as answers: «Host de destino inaccesible» does not.
 */
export function parsePing(out: string): { sent: number; received: number; avgMs: number | null } {
  const linux = /(\d+) packets transmitted, (\d+) (?:packets )?received/.exec(out);
  if (linux) {
    const avg = /= [\d.]+\/([\d.]+)\//.exec(out);
    return { sent: Number(linux[1]), received: Number(linux[2]), avgMs: avg ? Math.round(Number(avg[1])) : null };
  }
  const sentM = /(?:enviados|sent)\s*=\s*(\d+)/i.exec(out);
  const replies = out.split('\n').filter((l) => /ttl=/i.test(l));
  const times = replies.map((l) => TIME.exec(l)).filter(Boolean).map((m) => Number(m![1]));
  return {
    sent: sentM ? Number(sentM[1]) : 4,
    received: replies.length,
    avgMs: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null,
  };
}

// eslint-disable-next-line security/detect-unsafe-regex -- bounded repetitions, no nested unbounded quantifier
const IPV4_IN_LINE = /(\d{1,3}(?:\.\d{1,3}){3})/;

/** traceroute / tracert result: hops, hops that answered, and whether the last answer is the host. */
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
