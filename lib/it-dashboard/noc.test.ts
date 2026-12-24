import { describe, expect, it } from 'vitest';
import { certStatus, httpStatus, isValidHost, nocCaseDescription, parseCertTarget, pingStatus, uptimePercent, validateNocTarget, servedCertStatus, withRegisteredExpiry, worstStatus } from './noc';

describe('certificate on another port', () => {
  it('reads host and port, 443 by default', () => {
    expect(parseCertTarget('mail.example.com')).toEqual({ host: 'mail.example.com', port: 443 });
    expect(parseCertTarget('mail.example.com:9449')).toEqual({ host: 'mail.example.com', port: 9449 });
    for (const bad of ['mail.example.com:0', 'mail.example.com:70000', 'mail.example.com:', 'a b:443', ':443']) {
      expect(parseCertTarget(bad)).toBeNull();
    }
  });
  it('keeps the port of a pasted address and drops the default one', () => {
    const custom = validateNocTarget({ kind: 'cert', target: 'https://Mail.example.com:9449/' });
    expect(custom.ok && custom.value.target).toBe('mail.example.com:9449');
    const standard = validateNocTarget({ kind: 'cert', target: 'https://mail.example.com:443' });
    expect(standard.ok && standard.value.target).toBe('mail.example.com');
    expect(validateNocTarget({ kind: 'ping', target: 'mail.example.com:9449' }).ok).toBe(false);
  });
});

describe('served certificate', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  const base = { matchesHost: true, commonName: 'site.example.com', issuer: 'RapidSSL', ip: '10.0.0.5' };
  it('says who issued it and which address answered', () => {
    const r = servedCertStatus({ ...base, validTo: new Date('2027-02-24T23:59:59Z') }, now);
    expect(r.status).toBe('green');
    expect(r.detail).toContain('2027-02-24');
    expect(r.detail).toContain('RapidSSL');
    expect(r.detail).toContain('10.0.0.5');
  });
  it('does not take the date of a certificate of another name', () => {
    const r = servedCertStatus({ ...base, matchesHost: false, commonName: 'other.example.com', validTo: new Date('2020-01-01T00:00:00Z') }, now);
    expect(r.status).toBe('yellow');
    expect(r.detail).toContain('other.example.com');
    expect(r.detail).not.toContain('2020-01-01');
  });
  it('is red without a certificate', () => {
    expect(servedCertStatus({ ...base, matchesHost: false, validTo: null }, now).status).toBe('red');
  });
});

describe('registered expiration date', () => {
  const today = '2026-12-22';
  it('warns within 30 days or when passed, never red', () => {
    const ok = { status: 'green' as const, latencyMs: 10, detail: 'Responde' };
    expect(withRegisteredExpiry(ok, '2027-01-02', today).status).toBe('yellow');
    expect(withRegisteredExpiry(ok, '2026-12-01', today).status).toBe('yellow');
    expect(withRegisteredExpiry(ok, '2027-12-01', today).status).toBe('green');
    expect(withRegisteredExpiry(ok, '', today)).toEqual(ok);
  });
  it('decides the color of a certificate, over the date of the served one', () => {
    const now = new Date('2026-12-22T12:00:00Z');
    const read = (until: string) =>
      servedCertStatus({ validTo: new Date(`${until}T23:59:59Z`), matchesHost: true, commonName: 'site.example.com', issuer: 'CA', ip: '10.0.0.5' }, now);
    const soon = read('2027-01-02');
    expect(soon.status).toBe('yellow');
    const r = withRegisteredExpiry(soon, '2027-02-22', today);
    expect(r.status).toBe('green');
    expect(r.detail).toContain('Vigente hasta 2027-02-22');
    expect(r.detail).toContain('el servidor publica 2027-01-02');
    expect(withRegisteredExpiry(read('2027-12-01'), '2027-01-10', today).status).toBe('yellow');
    expect(withRegisteredExpiry(read('2026-12-01'), '2027-02-22', today).status).toBe('green');
    expect(withRegisteredExpiry(read('2027-12-01'), '2026-12-01', today).status).toBe('yellow');
    expect(withRegisteredExpiry(read('2026-12-01'), '2026-12-01', today).status).toBe('red');
    expect(withRegisteredExpiry(soon, '', today)).toEqual(soon);
  });
  it('never hides that the certificate could not be read', () => {
    const down = certStatus(null, new Date('2026-12-22T12:00:00Z'), 'tiempo agotado');
    expect(withRegisteredExpiry(down, '2027-12-01', today).status).toBe('red');
  });
});

describe('noc automatic case', () => {
  it('keeps the requested text and fills the parentheses with the service data', () => {
    const d = nocCaseDescription({
      name: 'Servidor SAP',
      kind: 'ping',
      target: '192.168.10.3',
      detail: 'No responde',
      detectedAt: new Date('2026-12-01T21:01:00Z'),
    });
    expect(d.startsWith('Validar servicio afectado (Servidor SAP · Ping (equipo / servidor / IP) · 192.168.10.3 · No responde')).toBe(true);
    expect(d.endsWith(') y restablecerlo')).toBe(true);
    expect(d.length).toBeLessThanOrEqual(1000);
  });
});

describe('noc status rules', () => {
  it('ping: green when fast, yellow when slow, red when no answer', () => {
    expect(pingStatus(12).status).toBe('green');
    expect(pingStatus(350).status).toBe('yellow');
    expect(pingStatus(null).status).toBe('red');
  });

  it('http: 2xx green, 4xx yellow, 5xx and no answer red', () => {
    expect(httpStatus(200, 100).status).toBe('green');
    expect(httpStatus(200, 4000).status).toBe('yellow');
    expect(httpStatus(404, 100).status).toBe('yellow');
    expect(httpStatus(503, 100).status).toBe('red');
    expect(httpStatus(null, null, 'tiempo agotado').status).toBe('red');
  });

  it('cert: green over 30 days, yellow within 30 days, red when expired', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    expect(certStatus(new Date('2027-06-01T00:00:00Z'), now).status).toBe('green');
    expect(certStatus(new Date('2026-12-20T00:00:00Z'), now).status).toBe('yellow');
    expect(certStatus(new Date('2026-11-20T00:00:00Z'), now).status).toBe('red');
    expect(certStatus(null, now).status).toBe('red');
  });

  it('worst status and uptime', () => {
    expect(worstStatus(['green', 'yellow', 'red'])).toBe('red');
    expect(worstStatus(['green', 'yellow'])).toBe('yellow');
    expect(worstStatus([])).toBe('unknown');
    expect(uptimePercent(['green', 'yellow', 'red', 'green'])).toBe(75);
    expect(uptimePercent([])).toBeNull();
  });
});

describe('noc target validation', () => {
  it('accepts hosts and IPv4, rejects injections and bad IPs', () => {
    expect(isValidHost('10.0.0.10')).toBe(true);
    expect(isValidHost('gsslatam.com')).toBe(true);
    expect(isValidHost('300.1.1.1')).toBe(false);
    expect(isValidHost('1.2.3')).toBe(false);
    expect(isValidHost('-c 5 host')).toBe(false);
    expect(isValidHost('host;rm')).toBe(false);
  });

  it('normalizes ping and cert targets and requires a URL for http', () => {
    const ping = validateNocTarget({ kind: 'ping', name: '', target: 'https://Server.local/x' });
    expect(ping).toEqual({ ok: true, value: { kind: 'ping', name: 'server.local', target: 'server.local', notes: '', expiresOn: '' } });
    const dated = validateNocTarget({ kind: 'cert', target: 'gsslatam.com', expiresOn: '2027-01-02' });
    expect(dated.ok && dated.value.expiresOn).toBe('2027-01-02');
    expect(validateNocTarget({ kind: 'cert', target: 'gsslatam.com', expiresOn: '2027-02-30' }).ok).toBe(false);
    const withNotes = validateNocTarget({ kind: 'ping', name: 'AD', target: '10.0.0.5', notes: '  Servidor de dominio  ' });
    expect(withNotes.ok && withNotes.value.notes).toBe('Servidor de dominio');
    expect(validateNocTarget({ kind: 'ping', target: '10.0.0.5', notes: 'x'.repeat(501) }).ok).toBe(false);
    expect(validateNocTarget({ kind: 'http', name: 'Web', target: 'gsslatam.com' }).ok).toBe(false);
    expect(validateNocTarget({ kind: 'http', name: 'Web', target: 'https://www.gsslatam.com' }).ok).toBe(true);
    expect(validateNocTarget({ kind: 'ftp', target: 'x' }).ok).toBe(false);
  });
});
