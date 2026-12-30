import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let save: typeof import('../appearanceSave').saveAppearance;
let sent: Record<string, unknown>[];
let answers: ((response: Response | Error) => void)[];

beforeEach(async () => {
  sent = [];
  answers = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((_: string, init: { body: FormData }) => {
      sent.push(Object.fromEntries(init.body.entries()));
      return new Promise<Response>((resolve, reject) =>
        answers.push((r) => (r instanceof Error ? reject(r) : resolve(r)))
      );
    })
  );
  vi.resetModules();
  ({ saveAppearance: save } = await import('../appearanceSave'));
});
afterEach(() => vi.unstubAllGlobals());

const ok = () => Response.json({});
const started = (count: number) => vi.waitFor(() => expect(sent).toHaveLength(count));

describe('Saves of the appearance', () => {
  it('sends one at a time, in order, and reads the session once at the end', async () => {
    const refresh = vi.fn(async () => undefined);
    const first = save({ uiFont: 'google:Lato' }, refresh);
    const second = save({ uiFont: 'google:Montserrat' }, refresh);
    await started(1);
    answers[0](ok());
    await first;
    expect(refresh).not.toHaveBeenCalled();
    await started(2);
    answers[1](ok());
    await second;
    expect(sent).toEqual([{ uiFont: 'google:Lato' }, { uiFont: 'google:Montserrat' }]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('a failure does not stop the next save and tells the reason of the server', async () => {
    const refresh = vi.fn(async () => undefined);
    const refused = save({ uiFont: 'x' }, refresh);
    const lost = save({ colorScheme: 'dark' }, refresh);
    const last = save({ themePalette: 'azul' });
    await started(1);
    answers[0](Response.json({ error: 'Letra no válida' }, { status: 400 }));
    expect(await refused).toEqual({ ok: false, error: 'Letra no válida' });
    await started(2);
    answers[1](new Error('offline'));
    expect(await lost).toEqual({ ok: false, error: null });
    await started(3);
    answers[2](ok());
    expect(await last).toEqual({ ok: true });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('still reads the session when only an earlier save worked', async () => {
    const refresh = vi.fn(async () => undefined);
    void save({ uiFont: 'google:Lato' }, refresh);
    const second = save({ uiFont: 'google:Montserrat' }, refresh);
    await started(1);
    answers[0](ok());
    await started(2);
    answers[1](new Error('offline'));
    await second;
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
