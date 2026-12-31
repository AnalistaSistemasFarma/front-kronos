import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ pool: vi.fn() }));
vi.mock('../../mssqlPool', () => ({ sql: { Int: 'INT', NVarChar: (size: number) => `NVARCHAR(${size})` }, withMssqlPool: m.pool }));

import { isSignatureTaskName, mayCelebrate, requestMayCelebrate } from '../celebrationMarker';

describe('mayCelebrate', () => {
  it('needs an exact «no» on every process', () => {
    const normal = { sgc_templates_only: false, has_signature: 0 };
    expect(mayCelebrate([normal, { sgc_templates_only: 0, has_signature: 0 }])).toBe(true);
    for (const mark of [true, 1, null]) {
      expect(mayCelebrate([{ ...normal, sgc_templates_only: mark }])).toBe(false);
      expect(mayCelebrate([normal, { ...normal, sgc_templates_only: mark }])).toBe(false);
    }
  });

  it('needs an exact «no» to the signature', () => {
    for (const has_signature of [1, null, undefined]) {
      expect(mayCelebrate([{ sgc_templates_only: false, has_signature }])).toBe(false);
      expect(mayCelebrate([{ sgc_templates_only: false, has_signature: 0 }, { sgc_templates_only: false, has_signature }])).toBe(false);
    }
    expect(mayCelebrate([{}])).toBe(false);
    expect(mayCelebrate([])).toBe(false);
  });
});

describe('isSignatureTaskName', () => {
  it('finds the word, with any case or accent', () => {
    for (const name of ['Solicitud de Firma', 'FIRMA', 'Firmar documento', 'Enviar a firmas', 'Contrato firmado', 'fírma_contrato', '2. Firma: gerencia']) {
      expect(isSignatureTaskName(name), name).toBe(true);
    }
  });

  it('is not part of another word', () => {
    for (const name of ['Confirmar pago', 'Confirmación', 'Publicar en firme', 'Afirmar', '', null, undefined]) {
      expect(isSignatureTaskName(name), String(name)).toBe(false);
    }
  });
});

describe('requestMayCelebrate', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('does not read without a request', async () => {
    m.pool.mockClear();
    for (const id of [null, undefined, 'x', 0]) expect(await requestMayCelebrate(id)).toBe(false);
    expect(m.pool).not.toHaveBeenCalled();
  });

  it('gives up when the database is slow, so the close is answered', async () => {
    m.pool.mockReturnValue(new Promise(() => undefined));
    const answer = requestMayCelebrate(5, 12);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await answer).toBe(false);
  });

  it('cancels the query that is late, and does not start it when the connection is the late one', async () => {
    const request = { input: vi.fn().mockReturnThis(), query: vi.fn(() => new Promise(() => undefined)), cancel: vi.fn() };
    m.pool.mockImplementation((work: (pool: unknown) => unknown) => work({ request: () => request }));
    const answer = requestMayCelebrate(5, 12);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await answer).toBe(false);
    expect(request.cancel).toHaveBeenCalledTimes(1);

    request.query.mockClear();
    m.pool.mockImplementation(async (work: (pool: unknown) => unknown) => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return work({ request: () => request });
    });
    const late = requestMayCelebrate(5, 12);
    await vi.advanceTimersByTimeAsync(2500);
    expect(await late).toBe(false);
    expect(request.query).not.toHaveBeenCalled();
  });

  it('asks for the signature field of the process and for the signature tasks of the request', async () => {
    const answers = (rows: unknown[]) => {
      const request = { input: vi.fn().mockReturnThis(), query: vi.fn().mockResolvedValue({ recordset: rows }), cancel: vi.fn() };
      m.pool.mockImplementation(async (work: (pool: unknown) => unknown) => work({ request: () => request }));
      return request;
    };
    const request = answers([{ sgc_templates_only: false, has_signature: 0 }]);
    expect(await requestMayCelebrate(5, 12)).toBe(true);
    expect(request.input.mock.calls).toEqual([['id_request', 'INT', 5], ['id_process', 'INT', 12], ['signature_field', 'NVARCHAR(30)', 'orion_signature']]);
    const text = String(request.query.mock.calls[0][0]);
    expect(text).toMatch(/pff\.field_type = @signature_field AND pff\.active = 1/);
    for (const marker of ['[orionFile:', '[orionAuth]', '[orionReview]']) expect(text).toContain(marker);
    expect(text).not.toMatch(/\b(UPDATE|INSERT|DELETE|MERGE)\b/i);

    answers([{ sgc_templates_only: false, has_signature: 1 }]);
    expect(await requestMayCelebrate(5, 12)).toBe(false);
  });

  it('a failure means no', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    m.pool.mockRejectedValue(new Error('down'));
    expect(await requestMayCelebrate(5)).toBe(false);
  });
});
