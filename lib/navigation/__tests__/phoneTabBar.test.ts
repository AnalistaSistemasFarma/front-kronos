import { describe, expect, it } from 'vitest';
import { isPhoneTabRoute } from '../phoneTabBar';

describe('isPhoneTabRoute', () => {
  it('is on in the chat list only', () => {
    expect(isPhoneTabRoute('/process/chat')).toBe(true);
    expect(isPhoneTabRoute('/process/chat/')).toBe(true);
  });

  it('is off in conversations, other chat pages and other modules', () => {
    for (const path of ['/process/chat/grupo/7', '/process/chat/horus', '/process/chat/controls', '/process/correo', '/process', '', null, undefined]) {
      expect(isPhoneTabRoute(path)).toBe(false);
    }
  });
});
