import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ lookup: vi.fn(), checkPortList: vi.fn() }));
vi.mock('node:dns/promises', () => ({ lookup: m.lookup, default: { lookup: m.lookup } }));
vi.mock('../nocPorts', () => ({ checkPortList: m.checkPortList }));

import type { AppServer } from '../inHouseApps';
import { checkPublicPorts, isPublicIpv4 } from '../publicPorts';

const server = (environment: AppServer['environment'], ports: number[]): AppServer => ({
  id: 1,
  environment,
  name: 'a',
  host: '10.0.0.1',
  ports: ports.map((port) => ({ port, label: '', exposure: 'internal' })),
});

beforeEach(() => {
  m.lookup.mockReset().mockResolvedValue({ address: '203.0.113.5' });
  m.checkPortList.mockReset().mockImplementation(async (_host: string, list: Array<{ port: number }>) =>
    list.map((p) => ({ ...p, state: p.port === 443 ? 'open' : 'no-answer' }))
  );
});

describe('own applications: public address', () => {
  it('tells public from internal addresses', () => {
    expect(['10.1.1.1', '172.20.0.1', '192.168.1.1', '127.0.0.1', '100.64.0.1', '169.254.1.1', '::1', 'x'].some(isPublicIpv4)).toBe(false);
    expect(isPublicIpv4('172.32.0.1')).toBe(true);
  });

  it('tries the production ports once and returns the ones that answer', async () => {
    const result = await checkPublicPorts('https://app.example.com:8445/x', [server('production', [443, 3003]), server('production', [443]), server('testing', [3030])]);
    expect(m.lookup).toHaveBeenCalledWith('app.example.com', { family: 4 });
    expect(m.checkPortList).toHaveBeenCalledExactlyOnceWith('203.0.113.5', [{ port: 443 }, { port: 3003 }]);
    expect(result).toEqual({ status: 'checked', answering: [443] });
  });

  it('is not conclusive when the address is internal or does not resolve', async () => {
    m.lookup.mockResolvedValueOnce({ address: '10.0.0.9' });
    expect((await checkPublicPorts('https://a.example.com', [server('production', [443])])).status).toBe('not-public');
    m.lookup.mockRejectedValueOnce(new Error('ENOTFOUND'));
    expect((await checkPublicPorts('https://a.example.com', [server('production', [443])])).status).toBe('not-public');
    expect((await checkPublicPorts('', [server('production', [443])])).status).toBe('none');
    expect((await checkPublicPorts('https://a.example.com', [server('testing', [443])])).status).toBe('none');
    expect(m.checkPortList).not.toHaveBeenCalled();
  });
});
