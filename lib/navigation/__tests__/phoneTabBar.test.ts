import { describe, expect, it } from 'vitest';
import { isPhoneTabRoot } from '../phoneTabBar';

describe('isPhoneTabRoot', () => {
  it('is the page each tab opens', () => {
    for (const path of ['/process', '/process/chat', '/process/proyectos', '/process/reuniones', '/process/correo', '/process/chat/']) {
      expect(isPhoneTabRoot(path)).toBe(true);
    }
  });

  it('is not a detail page or another module: they show the back arrow', () => {
    for (const path of ['/process/chat/grupo/7', '/process/chat/controls', '/process/proyectos/91', '/process/salas', '/dashboard/tickets', '/profile', '', null, undefined]) {
      expect(isPhoneTabRoot(path)).toBe(false);
    }
  });
});
