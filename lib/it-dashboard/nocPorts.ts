import net from 'node:net';
import { parseCertTarget, type NocKind } from './noc';

/**
 * «Validar servicio» with ports (2026-12-22, Cristian Baldion): tries a TCP connection to
 * the ports registered for the address and to a short list of common ones. It is not a full
 * scan of the 65535 ports: that is slow and firewalls take it as an attack.
 */

export const COMMON_PORTS: ReadonlyArray<{ port: number; label: string }> = [
  { port: 21, label: 'FTP' },
  { port: 22, label: 'SSH' },
  { port: 25, label: 'Correo SMTP' },
  { port: 53, label: 'DNS' },
  { port: 80, label: 'Web HTTP' },
  { port: 110, label: 'Correo POP3' },
  { port: 135, label: 'RPC de Windows' },
  { port: 139, label: 'NetBIOS' },
  { port: 143, label: 'Correo IMAP' },
  { port: 389, label: 'Directorio LDAP' },
  { port: 443, label: 'Web HTTPS' },
  { port: 445, label: 'Carpetas compartidas' },
  { port: 465, label: 'Correo SMTP seguro' },
  { port: 554, label: 'Video RTSP' },
  { port: 587, label: 'Correo SMTP (envío)' },
  { port: 636, label: 'Directorio LDAP seguro' },
  { port: 993, label: 'Correo IMAP seguro' },
  { port: 995, label: 'Correo POP3 seguro' },
  { port: 1433, label: 'SQL Server' },
  { port: 3306, label: 'MySQL' },
  { port: 3389, label: 'Escritorio remoto' },
  { port: 5432, label: 'PostgreSQL' },
  { port: 5985, label: 'Administración de Windows' },
  { port: 8080, label: 'Web alterno' },
  { port: 8443, label: 'Web seguro alterno' },
  { port: 9100, label: 'Impresora' },
  { port: 30015, label: 'SAP HANA' },
  { port: 40000, label: 'SAP B1 (SLD)' },
  { port: 50000, label: 'SAP Service Layer' },
];

export type PortState = 'open' | 'closed' | 'no-answer';

export interface PortToCheck {
  port: number;
  label: string;
  /** Registered in the dashboard for this address: it is expected to be open. */
  registered: boolean;
}

export interface PortResult extends PortToCheck {
  state: PortState;
}

/** Port of a monitored service, or null for ping. */
export function registeredPort(kind: NocKind, target: string): number | null {
  if (kind === 'cert') return parseCertTarget(target)?.port ?? null;
  if (kind !== 'http') return null;
  try {
    const url = new URL(target);
    return url.port ? Number(url.port) : url.protocol === 'http:' ? 80 : 443;
  } catch {
    return null;
  }
}

/** Registered ports first, then the common ones, without repeating. */
export function portsToCheck(registered: number[]): PortToCheck[] {
  const own = [...new Set(registered)].sort((a, b) => a - b);
  const labelOf = (port: number) => COMMON_PORTS.find((p) => p.port === port)?.label ?? 'Servicio registrado';
  return [
    ...own.map((port) => ({ port, label: labelOf(port), registered: true })),
    ...COMMON_PORTS.filter((p) => !own.includes(p.port)).map((p) => ({ ...p, registered: false })),
  ];
}

const STATE_TEXT: Record<PortState, string> = { open: 'ABIERTO', closed: 'cerrado', 'no-answer': 'sin respuesta' };

/** Console text and summary. Only a registered port that is not open counts as a failure. */
export function describePorts(results: PortResult[]): { output: string; ok: boolean; summary: string } {
  const output = results
    .map((r) => `${String(r.port).padEnd(7)}${STATE_TEXT[r.state].padEnd(15)}${r.label}${r.registered ? ' (registrado)' : ''}`)
    .join('\n');
  const open = results.filter((r) => r.state === 'open').map((r) => r.port);
  const failing = results.filter((r) => r.registered && r.state !== 'open').map((r) => r.port);
  const found = open.length ? `Abiertos: ${open.join(', ')}.` : 'Ningún puerto abierto.';
  return {
    output,
    ok: failing.length === 0,
    summary: `${results.length} puertos revisados. ${found}${failing.length ? ` No abren los registrados: ${failing.join(', ')}.` : ''}`,
  };
}

const PORT_TIMEOUT_MS = 2000;
const BATCH = 10;

function checkPort(host: string, port: number): Promise<PortState> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const finish = (state: PortState) => {
      socket.destroy();
      resolve(state);
    };
    socket.setTimeout(PORT_TIMEOUT_MS);
    socket.once('connect', () => finish('open'));
    socket.once('timeout', () => finish('no-answer'));
    socket.once('error', (err: NodeJS.ErrnoException) => finish(err.code === 'ECONNREFUSED' ? 'closed' : 'no-answer'));
  });
}

/** Opens and closes one connection per port, a few at a time. The host must be validated before. */
export async function checkPorts(host: string, registered: number[]): Promise<PortResult[]> {
  return checkPortList(host, portsToCheck(registered));
}

/** Same check, only for the given ports. */
export async function checkPortList<T extends { port: number }>(host: string, list: T[]): Promise<Array<T & { state: PortState }>> {
  const out: Array<T & { state: PortState }> = [];
  for (let i = 0; i < list.length; i += BATCH) {
    out.push(...(await Promise.all(list.slice(i, i + BATCH).map(async (p) => ({ ...p, state: await checkPort(host, p.port) })))));
  }
  return out;
}
