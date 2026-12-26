import { describe, expect, it } from 'vitest';
import { isPhoneTabRoute } from '../phoneTabBar';

describe('isPhoneTabRoute', () => {
  it('is on in the main page of each tab', () => {
    for (const path of ['/process/chat', '/process/proyectos', '/process/reuniones', '/process/correo']) {
      expect(isPhoneTabRoute(path)).toBe(true);
    }
    expect(isPhoneTabRoute('/process/chat/')).toBe(true);
  });

  it('is off in detail pages and other modules', () => {
    for (const path of ['/process/chat/grupo/7', '/process/chat/horus', '/process/chat/controls', '/process/proyectos/91', '/process/proyectos/configuracion', '/process', '', null, undefined]) {
      expect(isPhoneTabRoute(path)).toBe(false);
    }
  });
});
