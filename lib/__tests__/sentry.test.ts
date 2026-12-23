import { afterEach, describe, it, expect, vi } from 'vitest';
import { dropPrivateRequestBody, isPollingPath, makeTracesSampler, sentryBaseOptions, sentryEnvironment, tracesRateFor } from '../sentry';

describe('Sentry: rutas de sondeo sin trazas (cuota de spans, 2026-10-01)', () => {
  it('reconoce las rutas de sondeo con método, query o URL completa', () => {
    expect(isPollingPath('GET /api/chat/agent/inbox?wait=25')).toBe(true);
    expect(isPollingPath('POST /api/chat/agent/ack')).toBe(true);
    expect(isPollingPath('/api/chat/agent/voice')).toBe(true);
    expect(isPollingPath('GET /api/chat/conversations/12/poll?after=57')).toBe(true);
    expect(isPollingPath('POST /api/chat/conversations/[id]/voice')).toBe(true);
    expect(isPollingPath('GET /api/chat/conversations')).toBe(true);
    expect(isPollingPath('https://groupsharedservices.farmalogica.com:8445/api/chat/pulse?since=9')).toBe(true);
    expect(isPollingPath('GET /api/notifications?status=unread')).toBe(true);
  });

  it('no confunde rutas normales', () => {
    expect(isPollingPath('POST /api/chat/conversations/12/messages')).toBe(false);
    expect(isPollingPath('PATCH /api/notifications/read')).toBe(false);
    expect(isPollingPath('GET /api/help-desk/tickets')).toBe(false);
    expect(isPollingPath('/process/help-desk/create-ticket')).toBe(false);
    expect(isPollingPath(undefined)).toBe(false);
  });

  it('el sampler devuelve 0 en sondeo aunque el padre venga muestreado', () => {
    const sampler = makeTracesSampler(0.1);
    expect(sampler({ name: 'GET /api/chat/agent/inbox', parentSampled: true })).toBe(0);
    expect(sampler({ name: 'GET', attributes: { 'http.target': '/api/chat/pulse?since=1' } })).toBe(0);
    expect(sampler({ name: 'GET', normalizedRequest: { url: 'http://x/api/chat/agent/inbox?wait=25' } })).toBe(0);
  });

  it('el resto usa la tasa o respeta al padre', () => {
    const sampler = makeTracesSampler(0.1);
    expect(sampler({ name: 'GET /api/help-desk/tickets' })).toBe(0.1);
    expect(sampler({ name: 'GET /api/help-desk/tickets', parentSampled: true })).toBe(1);
    expect(sampler({ name: 'GET /api/help-desk/tickets', parentSampled: false })).toBe(0);
  });

  it('quita la integración de Prisma y conserva las demás', () => {
    const result = sentryBaseOptions.integrations([{ name: 'Http' }, { name: 'Prisma' }, { name: 'Console' }]);
    expect(result.map((i) => i.name)).toEqual(['Http', 'Console']);
  });
});

describe('Sentry: environment of each server', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('the production proxy and both blue/green colors are production; the testing ports are not', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const byPort = (port: string) => {
      vi.stubEnv('PORT', port);
      return sentryEnvironment();
    };
    expect(['3003', '3041', '3042'].map(byPort)).toEqual(['production', 'production', 'production']);
    expect(['3030', '3032', '3033', '3100', ''].map(byPort)).toEqual(Array(5).fill('testing'));
  });

  it('the server keeps 1 % of traces, also in production; the production browser keeps 10 %', () => {
    expect(tracesRateFor('production', false)).toBe(0.01);
    expect(tracesRateFor('testing', false)).toBe(0.01);
    expect(tracesRateFor('testing', true)).toBe(0.01);
    expect(tracesRateFor('production', true)).toBe(0.1);
  });

  it('an empty DSN turns Sentry off (CI)', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', '');
    vi.resetModules();
    const { sentryBaseOptions: options } = await import('../sentry');
    expect(options.enabled).toBe(false);
  });
});

describe('private request bodies', () => {
  const event = (url: string) => ({ type: 'transaction' as const, request: { url, data: '{"token":"1.7.0.x","candidateId":3}' } });

  it('never sends the body of the vote, the identification or the public forms', () => {
    for (const url of [
      'https://app.example/api/public/sst-elections/abcdefgh23/vote',
      'https://app.example/api/public/sst-elections/abcdefgh23/identify?x=1',
      'https://app.example/api/sst-elections/4/voters',
      'https://app.example/api/public/external-form/9/submit',
    ]) {
      expect(sentryBaseOptions.beforeSend(event(url)).request).toEqual({ url });
      expect(sentryBaseOptions.beforeSendTransaction(event(url)).request).toEqual({ url });
    }
  });

  it('drops the body when the route is unknown and keeps the rest of the event', () => {
    const clean = dropPrivateRequestBody({ message: 'boom', request: { data: 'secret' } });
    expect(clean).toEqual({ message: 'boom', request: {} });
  });

  it('leaves the other routes as they were', () => {
    const other = event('https://app.example/api/help-desk/tickets');
    expect(dropPrivateRequestBody(other)).toBe(other);
  });
});
