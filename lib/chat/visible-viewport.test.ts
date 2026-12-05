import { afterEach, expect, it, vi } from 'vitest';
const hooks = vi.hoisted(() => ({ effects: [] as Array<() => void | (() => void)> }));
vi.mock('react', () => ({
  useRef: (current: unknown) => ({ current }),
  useEffect: (effect: () => void | (() => void)) => hooks.effects.push(effect),
}));
import { useAltoVisible, usuarioInteractuando } from '../../components/chat/useAltoVisible';
afterEach(() => { hooks.effects.length = 0; vi.unstubAllGlobals(); });

it('coalesces viewport events and skips identical geometry; removes listeners on cleanup', () => {
  const listeners = new Map<string, () => void>();
  const frames: Array<() => void> = [];
  const setProperty = vi.fn();
  const removeProperty = vi.fn();
  const notify = vi.fn();
  const vv = {
    height: 720, offsetTop: 0,
    addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
  };
  const classes = new Set<string>();
  const classList = {
    toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)),
    remove: (c: string) => classes.delete(c),
  };
  vi.stubGlobal('document', { documentElement: { style: { setProperty, removeProperty }, classList } });
  vi.stubGlobal('window', { visualViewport: vv, innerHeight: 720,
    requestAnimationFrame: (fn: () => void) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame: vi.fn(),
  });
  useAltoVisible(notify);
  const cleanup = hooks.effects[0]();
  expect(notify).toHaveBeenCalledTimes(1);
  listeners.get('scroll')!();
  listeners.get('resize')!();
  expect(frames).toHaveLength(1);
  frames.shift()!();
  expect(notify).toHaveBeenCalledTimes(1);
  vv.height = 400;
  vv.offsetTop = 12;
  listeners.get('resize')!();
  frames.shift()!();
  expect(notify).toHaveBeenCalledTimes(2);
  expect(setProperty).toHaveBeenLastCalledWith('--desplazamiento-visible', '12px');
  // 320 px less than the window: the keyboard is open.
  expect(classes.has('teclado-abierto')).toBe(true);
  cleanup?.();
  expect(classes.has('teclado-abierto')).toBe(false);
  expect(listeners.size).toBe(0);
  expect(removeProperty).toHaveBeenCalledTimes(2);
});

it('marks the keyboard open on iPhone, where innerHeight shrinks with it', () => {
  const listeners = new Map<string, () => void>();
  const classes = new Set<string>();
  const classList = {
    toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)),
    remove: (c: string) => classes.delete(c),
    contains: (c: string) => classes.has(c),
  };
  const vv = {
    height: 844, offsetTop: 0, scale: 1,
    addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
  };
  const frames: Array<() => void> = [];
  const win = { visualViewport: vv, innerHeight: 844, innerWidth: 390,
    requestAnimationFrame: (fn: () => void) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame: vi.fn(),
  };
  vi.stubGlobal('document', { documentElement: {
    style: { setProperty: vi.fn(), removeProperty: vi.fn() }, classList, clientWidth: 390, clientHeight: 844,
  } });
  vi.stubGlobal('window', win);
  useAltoVisible();
  const cleanup = hooks.effects[0]();
  expect(classes.has('teclado-abierto')).toBe(false);
  vv.height = 470;
  win.innerHeight = 470;
  listeners.get('resize')!();
  frames.shift()!();
  expect(classes.has('teclado-abierto')).toBe(true);
  vv.height = 844;
  win.innerHeight = 844;
  listeners.get('resize')!();
  frames.shift()!();
  expect(classes.has('teclado-abierto')).toBe(false);
  cleanup?.();
});

it('does not stay "touching" when touchend only reaches a detached node', () => {
  vi.useFakeTimers();
  try {
    class FakeElement extends EventTarget {
      constructor(private readonly field: boolean) { super(); }
      closest() { return this.field ? this : null; }
    }
    vi.stubGlobal('Element', FakeElement);
    const windowListeners = new Map<string, (e: unknown) => void>();
    const vv = { height: 844, offsetTop: 0, scale: 1, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal('document', { documentElement: {
      style: { setProperty: vi.fn(), removeProperty: vi.fn() },
      classList: { toggle: vi.fn(), remove: vi.fn(), contains: () => true },
      clientWidth: 390, clientHeight: 844,
    } });
    vi.stubGlobal('window', { visualViewport: vv, innerHeight: 844, innerWidth: 390, scrollX: 0, scrollY: 0,
      matchMedia: () => ({ matches: true }),
      addEventListener: (name: string, fn: (e: unknown) => void) => windowListeners.set(name, fn),
      removeEventListener: (name: string) => windowListeners.delete(name),
      requestAnimationFrame: vi.fn(), cancelAnimationFrame: vi.fn(),
    });
    const notify = vi.fn();
    useAltoVisible(notify);
    const cleanup = hooks.effects[0]();

    // Finger on a message that is re-rendered: touchend fires on the old node only.
    const message = new FakeElement(false);
    windowListeners.get('touchstart')!({ target: message });
    expect(usuarioInteractuando()).toBe(true);
    message.dispatchEvent(new Event('touchend'));
    vi.advanceTimersByTime(300);
    expect(usuarioInteractuando()).toBe(false);

    // Lost touchend (not even on the node): touching the text box clears it.
    windowListeners.get('touchstart')!({ target: new FakeElement(false) });
    vi.advanceTimersByTime(300);
    expect(usuarioInteractuando()).toBe(true);
    windowListeners.get('touchstart')!({ target: new FakeElement(true) });
    expect(usuarioInteractuando()).toBe(false);

    // And with no touch at all afterwards, it expires on its own.
    windowListeners.get('touchend')!({});
    windowListeners.get('touchstart')!({ target: new FakeElement(false) });
    vi.advanceTimersByTime(9000);
    expect(usuarioInteractuando()).toBe(false);
    cleanup?.();
  } finally {
    vi.useRealTimers();
  }
});

it('leaves CSS fallback intact without VisualViewport', () => {
  vi.stubGlobal('window', {});
  const notify = vi.fn();
  useAltoVisible(notify);
  expect(hooks.effects[0]()).toBeUndefined();
  expect(notify).not.toHaveBeenCalled();
});
