/**
 * Browser side of the device hint (see lib/chat/client-device.ts).
 *
 * The primary pointer decides: a phone or a tablet (iPad included, whose Safari claims to be a Mac)
 * has a coarse primary pointer; a laptop with a touch screen still has a fine one (mouse/trackpad).
 * `maxTouchPoints` backs it up for browsers without the media query.
 */
import { CLIENT_DEVICE_HEADER, type ClientDevice } from './client-device';

export function detectClientDevice(): ClientDevice | null {
  if (typeof window === 'undefined') return null;
  try {
    if (typeof window.matchMedia === 'function') {
      if (window.matchMedia('(pointer: coarse)').matches) return 'mobile';
      if (window.matchMedia('(pointer: fine)').matches) return 'desktop';
    }
    const touch = typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0;
    return touch > 1 ? 'mobile' : 'desktop';
  } catch {
    return null;
  }
}

/** Header to add to the request that sends a message. Empty when the device is unknown. */
export function clientDeviceHeaders(): Record<string, string> {
  const device = detectClientDevice();
  return device ? { [CLIENT_DEVICE_HEADER]: device } : {};
}
