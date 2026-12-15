import { describe, expect, it } from 'vitest';
import { currentOs, decodeConsole, parsePing, parseTrace, pingCommand, quickPingArgs, readQuickPing, traceCommand } from '../nocPlatform';

const WIN_PING_OK = `
Haciendo ping a 192.168.10.3 con 32 bytes de datos:
Respuesta desde 192.168.10.3: bytes=32 tiempo=2ms TTL=128
Respuesta desde 192.168.10.3: bytes=32 tiempo<1m TTL=128
Respuesta desde 192.168.10.3: bytes=32 tiempo=4ms TTL=128
Tiempo de espera agotado para esta solicitud.

Estadísticas de ping para 192.168.10.3:
    Paquetes: enviados = 4, recibidos = 3, perdidos = 1
`;

const WIN_PING_UNREACHABLE = `
Haciendo ping a 10.9.9.9 con 32 bytes de datos:
Respuesta desde 10.0.0.1: Host de destino inaccesible.
Respuesta desde 10.0.0.1: Host de destino inaccesible.
    Paquetes: enviados = 4, recibidos = 4, perdidos = 0
`;

const WIN_TRACERT = `
Traza a 201.245.174.10 sobre caminos de 15 saltos como máximo

  1    <1 ms    <1 ms    <1 ms  192.168.1.1
  2     3 ms     2 ms     2 ms  10.20.0.1
  3     *        *        *     Tiempo de espera agotado para esta solicitud.
`;

describe('noc platform', () => {
  it('picks the Windows commands in production and Linux ones elsewhere', () => {
    expect(currentOs('win32')).toBe('windows');
    expect(currentOs('linux')).toBe('linux');
    expect(quickPingArgs('windows', 'h')).toEqual(['-n', '1', '-w', '2000', 'h']);
    expect(pingCommand('windows', 'h').args[0]).toBe('-n');
    expect(traceCommand('windows', 'h').cmd).toBe('tracert');
    expect(traceCommand('linux', 'h').cmd).toBe('traceroute');
  });

  it('reads Spanish Windows ping and ignores «Host de destino inaccesible»', () => {
    expect(parsePing(WIN_PING_OK)).toEqual({ sent: 4, received: 3, avgMs: 2 });
    expect(parsePing(WIN_PING_UNREACHABLE).received).toBe(0);
    expect(readQuickPing('Respuesta desde 1.1.1.1: bytes=32 tiempo=14ms TTL=57')).toBe(14);
    expect(readQuickPing('Respuesta desde 10.0.0.1: Host de destino inaccesible.')).toBeNull();
    expect(readQuickPing('64 bytes from 1.1.1.1: icmp_seq=1 ttl=57 time=13.4 ms')).toBe(13);
  });

  it('reads Linux ping', () => {
    expect(parsePing('4 packets transmitted, 4 received, 0% packet loss\nrtt min/avg/max/mdev = 1/2.4/3/0.5 ms')).toEqual({ sent: 4, received: 4, avgMs: 2 });
  });

  it('reads tracert and finds where the route is cut', () => {
    expect(parseTrace(WIN_TRACERT, '201.245.174.10')).toMatchObject({ reached: false, answered: 2, lastIp: '10.20.0.1' });
  });

  it('decodes code page 850', () => {
    expect(decodeConsole(Buffer.from([0x6f, 0x70, 0x63, 0x69, 0xa2, 0x6e, 0x0d, 0x0a]), 'windows')).toBe('opción\n');
  });
});
