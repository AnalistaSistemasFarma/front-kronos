import { describe, expect, it, vi } from 'vitest';
import { alertRows, alertTitle, sendNocAlerts, type NocAlert } from '../nocAlerts';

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
    expect(r).toEqual({ emails: 1, teams: 0 });
  });

  it('can be switched off', async () => {
    const mailer = vi.fn();
    const r = await sendNocAlerts([down], { IT_NOC_ALERTS_ENABLED: 'false' }, mailer);
    expect(mailer).not.toHaveBeenCalled();
    expect(r).toEqual({ emails: 0, teams: 0 });
  });
});
