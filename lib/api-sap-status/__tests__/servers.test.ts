import { describe, expect, it } from 'vitest';
import { isProtected, parseServers, sourceOf, verdictOf, type ServerProbe } from '../servers';

function probe(over: Partial<ServerProbe> = {}): ServerProbe {
  return {
    id: 's1',
    label: 'Pruebas (.230)',
    host: 'api-230.ejemplo',
    inUse: true,
    ok: true,
    status: 200,
    latencyMs: 120,
    source: 'service-layer',
    guardStatus: 401,
    error: null,
    checkedAt: '2026-11-27T12:00:00.000Z',
    ...over,
  };
}

describe('parseServers', () => {
  it('lee la lista y marca el que usa SynerLink', () => {
    const list = parseServers(
      'Pruebas (.230)|https://api-230.ejemplo/;Producción (10.9)|https://api-109.ejemplo',
      '"https://api-109.ejemplo"'
    );
    expect(list).toEqual([
      { id: 's1', label: 'Pruebas (.230)', url: 'https://api-230.ejemplo', inUse: false },
      { id: 's2', label: 'Producción (10.9)', url: 'https://api-109.ejemplo', inUse: true },
    ]);
  });

  it('sin lista vigila solo SAP_API_URL', () => {
    expect(parseServers(undefined, 'http://127.0.0.1:4100')).toEqual([
      { id: 's0', label: 'Servidor que usa SynerLink', url: 'http://127.0.0.1:4100', inUse: true },
    ]);
  });

  it('ignora URL mal escritas, repetidas, con credenciales o de otro protocolo', () => {
    const list = parseServers('a|no-es-url;b|ftp://x;c|https://u:p@x.ejemplo;d|https://ok.ejemplo;e|https://ok.ejemplo', undefined);
    expect(list.map((s) => s.url)).toEqual(['https://ok.ejemplo']);
  });

  it('sin nada configurado no hay servidores', () => {
    expect(parseServers('', '')).toEqual([]);
  });
});

describe('sourceOf / isProtected', () => {
  it('reconoce la fuente de /health', () => {
    expect(sourceOf({ ok: true, source: 'espejo' })).toBe('espejo');
    expect(sourceOf({ ok: true })).toBeNull(); // versión anterior de la API
    expect(sourceOf({ ok: true, source: 'otra' })).toBeNull();
  });

  it('401 y 403 son protegida; 200 no', () => {
    expect(isProtected(401)).toBe(true);
    expect(isProtected(403)).toBe(true);
    expect(isProtected(200)).toBe(false);
    expect(isProtected(null)).toBeNull();
  });
});

describe('verdictOf', () => {
  it('todo bien', () => {
    const v = verdictOf([probe()]);
    expect(v.tone).toBe('ok');
    expect(v.findings[0].detail).toContain('exige token');
  });

  it('crítico si el servidor en uso no responde', () => {
    const v = verdictOf([probe({ ok: false, latencyMs: null, error: 'No respondió en 5 s.' })]);
    expect(v.tone).toBe('critical');
    expect(v.sub).toBe('No respondió en 5 s.');
  });

  it('solo aviso si cae un servidor que no está en uso', () => {
    const v = verdictOf([probe(), probe({ id: 's2', inUse: false, ok: false, error: 'x' })]);
    expect(v.tone).toBe('warning');
    expect(v.headline).toBe('1 de 2 servidores no responden');
  });

  it('crítico si responde datos sin token', () => {
    const v = verdictOf([probe({ guardStatus: 200 })]);
    expect(v.tone).toBe('critical');
    expect(v.headline).toContain('sin token');
  });

  it('aviso si está lenta', () => {
    expect(verdictOf([probe({ latencyMs: 2400 })]).tone).toBe('warning');
  });

  it('sin servidores queda en espera', () => {
    expect(verdictOf([]).tone).toBe('idle');
  });
});
