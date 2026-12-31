import { beforeEach, describe, expect, it, vi } from 'vitest';

type Step = 'load' | 'save';

let choose: typeof import('../fontChoice').chooseFont;
let page: string;
let failures: [string, Step][];
let loads: Record<string, (works: boolean) => void>;
let saves: Record<string, (works: boolean) => void>;
let applyTurn: number;

beforeEach(async () => {
  page = 'old';
  failures = [];
  loads = {};
  saves = {};
  applyTurn = 0;
  vi.resetModules();
  ({ chooseFont: choose } = await import('../fontChoice'));
});

/** Same contract as setFont of the theme: a font that is already loaded ("old") needs no answer. */
async function apply(key: string) {
  const turn = ++applyTurn;
  const works = key === 'old' || (await new Promise<boolean>((resolve) => (loads[key] = resolve)));
  if (!works) throw new Error('load');
  if (turn !== applyTurn) return null;
  page = key;
  return key;
}
const pick = (key: string) =>
  choose(key, {
    apply,
    save: () => new Promise<boolean>((resolve) => (saves[key] = resolve)),
    savedFont: 'old',
    onShown: () => undefined,
    onFailure: (step) => failures.push([key, step]),
  });
const saving = (key: string) => vi.waitFor(() => expect(saves[key]).toBeDefined());

describe('Choice of a font', () => {
  it('a refused save brings the saved font back', async () => {
    const a = pick('a');
    loads.a(true);
    await saving('a');
    expect(page).toBe('a');
    saves.a(false);
    await a;
    expect(page).toBe('old');
    expect(failures).toEqual([['a', 'save']]);
  });

  it('A is refused while B loads and B does not load: the saved font comes back', async () => {
    const a = pick('a');
    loads.a(true);
    await saving('a');
    const b = pick('b');
    saves.a(false);
    await a;
    loads.b(false);
    await b;
    expect(page).toBe('old');
    expect(failures).toEqual([['b', 'load']]);
  });

  it('B does not load and A is refused later: the saved font comes back', async () => {
    const a = pick('a');
    loads.a(true);
    await saving('a');
    const b = pick('b');
    loads.b(false);
    await b;
    expect(page).toBe('a');
    saves.a(false);
    await a;
    expect(page).toBe('old');
    expect(failures).toEqual([['b', 'load'], ['a', 'save']]);
  });

  it('A is refused while B loads and B works: B stays, without a notice', async () => {
    const a = pick('a');
    loads.a(true);
    await saving('a');
    const b = pick('b');
    saves.a(false);
    await a;
    loads.b(true);
    await saving('b');
    saves.b(true);
    await b;
    expect(page).toBe('b');
    expect(failures).toEqual([]);
  });

  it('a replaced font that does not load reports nothing', async () => {
    const a = pick('a');
    const b = pick('b');
    loads.a(false);
    await a;
    loads.b(true);
    await saving('b');
    saves.b(true);
    await b;
    expect(page).toBe('b');
    expect(failures).toEqual([]);
  });
});
