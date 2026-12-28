import { lookup } from 'node:dns/promises';
import net from 'node:net';
import type { AppServer } from './inHouseApps';
import { checkPortList } from './nocPorts';

/**
 * Own applications: tries the registered ports on the public address of the application
 * (2026-12-24). It runs inside the company network, so it is only a hint: an answer means
 * the declaration must be reviewed, and no answer does not prove that a port is closed outside.
 */

const NOT_PUBLIC = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['224.0.0.0', 3],
] as const) {
  NOT_PUBLIC.addSubnet(address, prefix, 'ipv4');
}

export const isPublicIpv4 = (address: string): boolean => net.isIPv4(address) && !NOT_PUBLIC.check(address, 'ipv4');

/**
 * `none`: there is nothing to try. `not-public`: the web address leads to the internal
 * network (or does not resolve), so it says nothing about the Internet.
 */
export type PublicCheck = { status: 'none' | 'not-public'; answering: [] } | { status: 'checked'; answering: number[] };

/** The web address belongs to production: testing servers are not compared with it. */
export async function checkPublicPorts(url: string, servers: AppServer[]): Promise<PublicCheck> {
  const ports = [...new Set(servers.filter((s) => s.environment === 'production').flatMap((s) => s.ports.map((p) => p.port)))];
  if (!url || !ports.length) return { status: 'none', answering: [] };
  let address: string;
  try {
    address = (await lookup(new URL(url).hostname, { family: 4 })).address;
  } catch {
    return { status: 'not-public', answering: [] };
  }
  if (!isPublicIpv4(address)) return { status: 'not-public', answering: [] };
  const results = await checkPortList(address, ports.map((port) => ({ port })));
  return { status: 'checked', answering: results.filter((r) => r.state === 'open').map((r) => r.port) };
}
