import { describe, expect, it } from 'vitest';
import { pushDevice, unblockSteps } from './unblockSteps';

describe('steps to allow blocked notices', () => {
  it.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5, 'iphone'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', 5, 'iphone'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', 0, 'desktop'],
    ['Mozilla/5.0 (Linux; Android 15) Chrome', 5, 'android'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10, 'desktop'],
  ])('%s with %d touch points is %s', (userAgent, touch, device) => {
    expect(pushDevice(userAgent, touch)).toBe(device);
  });

  it('sends each device to its own settings', () => {
    expect(unblockSteps('iphone', true).steps[1]).toBe('Entre a Notificaciones.');
    expect(unblockSteps('android', true).steps[1]).toMatch(/^Entre a Aplicaciones/);
    expect(unblockSteps('android', false).steps[0]).toMatch(/junto a la dirección/);
    expect(unblockSteps('desktop', false).blockedBy).toMatch(/^El navegador/);
  });
});
