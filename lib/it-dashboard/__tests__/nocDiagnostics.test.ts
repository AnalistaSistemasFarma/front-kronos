import { describe, expect, it } from 'vitest';
import { hostOf, parsePing, parseTrace } from '../nocChecks';

describe('noc diagnostics parsing', () => {
  it('reads ping results', () => {
    const ok = parsePing('4 packets transmitted, 4 received, 0% packet loss, time 3004ms\nrtt min/avg/max/mdev = 0.4/1.6/3.1/0.9 ms');
    expect(ok).toEqual({ sent: 4, received: 4, avgMs: 2 });
    const down = parsePing('4 packets transmitted, 0 received, 100% packet loss, time 3070ms');
    expect(down.received).toBe(0);
  });

  it('reads traceroute: reached, cut and no route', () => {
    const reached = parseTrace(' 1  10.0.0.1  0.5 ms\n 2  192.168.10.3  1.2 ms', '192.168.10.3');
    expect(reached).toMatchObject({ reached: true, answered: 2, lastIp: '192.168.10.3' });
    const cut = parseTrace(' 1  10.0.0.1  0.5 ms\n 2  *\n 3  *', '192.168.10.3');
    expect(cut).toMatchObject({ reached: false, answered: 1, lastIp: '10.0.0.1' });
    const none = parseTrace(' 1  *\n 2  *', '192.168.10.3');
    expect(none.answered).toBe(0);
  });

  it('takes the host of a web target', () => {
    expect(hostOf('http', 'https://www.gsslatam.com/x')).toBe('www.gsslatam.com');
    expect(hostOf('ping', '10.0.0.5')).toBe('10.0.0.5');
  });
});
