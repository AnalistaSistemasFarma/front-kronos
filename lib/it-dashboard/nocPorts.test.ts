import { describe, expect, it } from 'vitest';
import { COMMON_PORTS, describePorts, portsToCheck, registeredPort } from './nocPorts';

describe('ports of a monitored service', () => {
  it('reads the port of each kind of service', () => {
    expect(registeredPort('http', 'https://example.com/')).toBe(443);
    expect(registeredPort('http', 'http://example.com/')).toBe(80);
    expect(registeredPort('http', 'https://example.com:8081/x')).toBe(8081);
    expect(registeredPort('cert', 'mail.example.com:9449')).toBe(9449);
    expect(registeredPort('ping', '10.0.0.5')).toBeNull();
  });

  it('puts registered ports first and does not repeat them', () => {
    const list = portsToCheck([9449, 443, 443]);
    expect(list.slice(0, 2).map((p) => p.port)).toEqual([443, 9449]);
    expect(list.filter((p) => p.port === 443)).toHaveLength(1);
    expect(list).toHaveLength(COMMON_PORTS.length + 1);
  });

  it('fails only when a registered port is not open', () => {
    const web = { port: 443, label: 'Web HTTPS', registered: true };
    const ssh = { port: 22, label: 'SSH', registered: false, state: 'closed' as const };
    expect(describePorts([{ ...web, state: 'open' }, ssh]).ok).toBe(true);
    const down = describePorts([{ ...web, state: 'no-answer' }, ssh]);
    expect(down.ok).toBe(false);
    expect(down.summary).toContain('443');
  });
});
