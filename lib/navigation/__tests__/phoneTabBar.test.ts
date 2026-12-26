import { describe, expect, it } from 'vitest';
import { hasPhoneBackArrow } from '../phoneTabBar';

describe('hasPhoneBackArrow', () => {
  it('is off in the page each tab opens', () => {
    for (const path of ['/process', '/process/chat', '/process/proyectos', '/process/reuniones', '/process/correo', '/process/chat/', '', null, undefined]) {
      expect(hasPhoneBackArrow(path)).toBe(false);
    }
  });

  it('is off in a project, which has its own arrow', () => {
    expect(hasPhoneBackArrow('/process/proyectos/91')).toBe(false);
  });

  it('is on in detail pages and in the other modules', () => {
    for (const path of ['/process/chat/controls', '/process/proyectos/configuracion', '/process/salas', '/dashboard/tickets', '/profile']) {
      expect(hasPhoneBackArrow(path)).toBe(true);
    }
  });
});
