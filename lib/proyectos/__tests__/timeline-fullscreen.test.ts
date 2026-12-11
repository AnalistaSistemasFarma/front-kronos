import { describe, expect, it, vi } from 'vitest';
import { enterFullscreen, exitFullscreen, nativeFullscreenElement, overlayClosesOnKey, supportsNativeFullscreen } from '../timeline-fullscreen';

/*
 * Full screen of the project timelines (2026-12-10): native Fullscreen API when the browser allows
 * it on a non-video element, otherwise the full-viewport overlay (Safari on iPhone).
 */
describe('timeline full screen', () => {
  it('uses the native API when enabled and the element supports it (standard or WebKit)', async () => {
    const requestFullscreen = vi.fn().mockResolvedValue(undefined);
    expect(supportsNativeFullscreen({ fullscreenEnabled: true }, { requestFullscreen })).toBe(true);
    expect(await enterFullscreen({ fullscreenEnabled: true }, { requestFullscreen })).toBe('native');
    expect(requestFullscreen).toHaveBeenCalledWith({ navigationUI: 'hide' });

    const webkitRequestFullscreen = vi.fn();
    expect(await enterFullscreen({ webkitFullscreenEnabled: true }, { webkitRequestFullscreen })).toBe('native');
    expect(webkitRequestFullscreen).toHaveBeenCalled();
  });

  it('falls back to the overlay on iPhone Safari (no API for elements) or when the request is refused', async () => {
    // iPhone: document.fullscreenEnabled is false/undefined and elements have no requestFullscreen.
    expect(supportsNativeFullscreen({}, {})).toBe(false);
    expect(await enterFullscreen({}, {})).toBe('overlay');
    // Enabled but the element cannot.
    expect(await enterFullscreen({ fullscreenEnabled: true }, {})).toBe('overlay');
    // Refused (permissions policy, not a user gesture…).
    const requestFullscreen = vi.fn().mockRejectedValue(new TypeError('denied'));
    expect(await enterFullscreen({ fullscreenEnabled: true }, { requestFullscreen })).toBe('overlay');
  });

  it('exits native full screen only when it is on, and never throws', async () => {
    const exit = vi.fn().mockResolvedValue(undefined);
    await exitFullscreen({ fullscreenElement: null, exitFullscreen: exit });
    expect(exit).not.toHaveBeenCalled();
    await exitFullscreen({ fullscreenElement: {}, exitFullscreen: exit });
    expect(exit).toHaveBeenCalledTimes(1);
    const webkitExitFullscreen = vi.fn();
    await exitFullscreen({ webkitFullscreenElement: {}, webkitExitFullscreen });
    expect(webkitExitFullscreen).toHaveBeenCalled();
    await expect(exitFullscreen({ fullscreenElement: {}, exitFullscreen: vi.fn().mockRejectedValue(new Error('x')) })).resolves.toBeUndefined();
    expect(nativeFullscreenElement({ webkitFullscreenElement: 'el' })).toBe('el');
  });

  it('ESC closes the overlay unless a dialog or an open dropdown takes it first', () => {
    expect(overlayClosesOnKey({ key: 'Escape' }, false)).toBe(true);
    expect(overlayClosesOnKey({ key: 'Enter' }, false)).toBe(false);
    expect(overlayClosesOnKey({ key: 'Escape' }, true)).toBe(false);
    expect(overlayClosesOnKey({ key: 'Escape', defaultPrevented: true }, false)).toBe(false);
    expect(overlayClosesOnKey({ key: 'Escape', target: { closest: () => ({}) } }, false)).toBe(false);
    expect(overlayClosesOnKey({ key: 'Escape', target: { closest: () => null } }, false)).toBe(true);
  });
});
