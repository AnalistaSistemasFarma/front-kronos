import { describe, expect, it, vi } from 'vitest';
import { alertRows, alertTitle, sendNocAlerts, whatsappNumbers, whatsappParams, type NocAlert } from '../nocAlerts';

const down: NocAlert = {
  event: 'down',
  company: 'GSS',
  name: 'Servidor SAP',
  kind: 'ping',
  target: '192.168.10.3',
  detail: 'No responde',
  caseId: 416,
  at: new Date('2026-12-01T21:01:00Z'),
};

describe('noc alerts', () => {
  it('builds the title and rows', () => {
    expect(alertTitle(down)).toContain('CAÍDO: Servidor SAP (GSS)');
    expect(alertRows(down).find((r) => r.label === 'Caso de soporte')?.value).toBe('#416');
    expect(alertTitle({ ...down, event: 'restored' })).toContain('restablecido');
  });

  it('e-mails the TECNOLOGIA group by default and skips Teams without webhook', async () => {
    const mailer = vi.fn(async (msgs: Array<{ to: string }>) => msgs.map((m) => ({ to: m.to, ok: true as const })));
    const r = await sendNocAlerts([down], {}, mailer);
    expect(mailer).toHaveBeenCalledOnce();
    expect(mailer.mock.calls[0][0][0].to).toBe('TECNOLOGIA339@gsslatam.com');
    expect(r).toEqual({ emails: 1, teams: 0, whatsapp: 0 });
  });

  it('can be switched off', async () => {
    const mailer = vi.fn();
    const r = await sendNocAlerts([down], { IT_NOC_ALERTS_ENABLED: 'false' }, mailer);
    expect(mailer).not.toHaveBeenCalled();
    expect(r).toEqual({ emails: 0, teams: 0, whatsapp: 0 });
  });

  it('normalizes Colombian mobile numbers and builds the 4 template variables', () => {
    expect(whatsappNumbers('300 000 0001, +57 300-000-0002; 573000000001')).toEqual(['573000000001', '573000000002']);
    expect(whatsappNumbers('123')).toEqual([]);
    const p = whatsappParams(down);
    expect(p).toHaveLength(4);
    expect(p[0]).toBe('CAÍDO');
    expect(p[2]).toBe('Servidor SAP (192.168.10.3)');
    expect(p[3]).toContain('caso #416');
  });

  it('sends one WhatsApp per number when it is configured', async () => {
    const mailer = vi.fn(async () => []);
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const r = await sendNocAlerts(
      [down],
      {
        IT_NOC_ALERT_EMAILS: '',
        IT_NOC_WHATSAPP_TOKEN: 'test',
        IT_NOC_WHATSAPP_PHONE_ID: '123456',
        IT_NOC_WHATSAPP_TEMPLATE: 'noc_alerta',
        IT_NOC_WHATSAPP_TO: '3000000001,3000000002',
      },
      mailer
    );
    vi.unstubAllGlobals();
    expect(r.whatsapp).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
