import { describe, expect, it } from 'vitest';
import { isGratitudeMessage, normalizeForGratitude } from '../gratitude';

describe('Gratitude detection · positive cases', () => {
  it.each([
    'gracias',
    'Gracias!',
    'GRACIAS',
    'muchas gracias',
    'Mil gracias, Orus',
    'Muchísimas gracias 😊',
    'Le agradezco mucho',
    'te agradezco',
    'Se lo agradezco, muy amable',
    '¡Qué amable!',
    'que amable de su parte',
    'thanks',
    'Thank you so much',
    '🙏',
    '❤️',
    '😊',
    'ok gracias',
    'listo, gracias',
    'perfecto muchas gracias por la ayuda',
    'Gracias a usted',
    'gracias a todos',
  ])('«%s» is gratitude', (text) => {
    expect(isGratitudeMessage(text)).toBe(true);
  });

  it('long message that OPENS with thanks', () => {
    expect(
      isGratitudeMessage('Muchas gracias. Ahora necesito que revise el informe de ventas de noviembre y me diga qué pasó con Davita.')
    ).toBe(true);
  });

  it('long message that CLOSES with thanks', () => {
    expect(
      isGratitudeMessage('Por favor revise el informe de ventas de noviembre y confirme el total por cliente antes del viernes. Gracias!')
    ).toBe(true);
    expect(
      isGratitudeMessage('Por favor revise el informe de ventas de noviembre y confirme el total por cliente antes del viernes, mil gracias 🙏')
    ).toBe(true);
  });
});

describe('Gratitude detection · negative cases', () => {
  it.each([
    '',
    '   ',
    'hola',
    '¿Cómo va el informe?',
    'Revise la factura 1234',
    // «thanks to» (a cause), not gratitude.
    'gracias a que se cayó el servidor',
    'Gracias al cambio funcionó',
    // Not whole words.
    'desgraciadamente no cargó',
    'la gracia del asunto',
    'agradezcamos después',
  ])('«%s» is not gratitude', (text) => {
    expect(isGratitudeMessage(text)).toBe(false);
  });

  it('long technical message with «gracias a que…» in the middle', () => {
    expect(
      isGratitudeMessage(
        'El cierre de mes salió bien gracias a que el Service Layer respondió rápido, pero falta conciliar las facturas de OLP y revisar los asientos del 30.'
      )
    ).toBe(false);
  });

  it('long message with thanks buried in the middle', () => {
    expect(
      isGratitudeMessage(
        'Necesito el informe de ventas de noviembre. Ya le dije gracias a Juan por los datos, ahora revise las facturas de OLP y los asientos del 30 de noviembre.'
      )
    ).toBe(false);
  });

  it('null and undefined', () => {
    expect(isGratitudeMessage(null)).toBe(false);
    expect(isGratitudeMessage(undefined)).toBe(false);
  });
});

describe('Gratitude detection · normalization', () => {
  it('drops accents and case, keeps emojis', () => {
    expect(normalizeForGratitude('Qué AMABLE 🙏')).toBe('que amable 🙏');
  });
});

describe('Gratitude burst · throttle', () => {
  it('at most once every 30 s per conversation', async () => {
    const { takeBurstSlot, BURST_THROTTLE_MS } = await import('../gratitude-burst');
    expect(takeBurstSlot(901, 1_000)).toBe(true);
    expect(takeBurstSlot(901, 1_000 + BURST_THROTTLE_MS - 1)).toBe(false);
    expect(takeBurstSlot(902, 1_500)).toBe(true); // another conversation
    expect(takeBurstSlot(901, 1_000 + BURST_THROTTLE_MS)).toBe(true);
  });
});

describe('Gratitude celebration · formal and subtle', () => {
  it('default is the 🎉 confetti; the thumbs-up is the one-constant alternative', async () => {
    const { GRATITUDE_CELEBRATION } = await import('../gratitude-burst');
    expect(GRATITUDE_CELEBRATION).toBe('confetti');
  });

  it('under 1 s, few pieces, brand-neutral colors (no pink)', async () => {
    const { BURST_DURATION_MS, CONFETTI_COLORS, confettiCount } = await import('../gratitude-burst');
    expect(BURST_DURATION_MS).toBeLessThanOrEqual(1000);
    expect(confettiCount(390)).toBeLessThanOrEqual(12);
    expect(confettiCount(1400)).toBeLessThanOrEqual(16);
    for (const hex of CONFETTI_COLORS) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      // Pink = red dominant with blue above green; none of the colors is.
      expect(r > g && b > g && r > 180).toBe(false);
    }
  });

  it('does nothing without a DOM (server render)', async () => {
    const { gratitudeBurst } = await import('../gratitude-burst');
    expect(gratitudeBurst('ssr', { x: 0, y: 0 })).toBe(false);
    expect(gratitudeBurst('ssr', { x: 0, y: 0 }, 'thumbs-up')).toBe(false);
  });
});

describe('Grateful avatar · prefetch and play token', () => {
  it('the prefetched URL is exactly the one the next gesture shows, then a new one is prepared', async () => {
    const calls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = ((url: string) => {
      calls.push(url);
      return Promise.resolve(new Response(''));
    }) as typeof fetch;
    try {
      const { prefetchGratefulAvatar, markAgentGrateful, agentGratefulPlay, gratefulAvatarUrl } = await import('../agent-grateful');
      const src = '/api/avatar/agent/horus?v=1';
      prefetchGratefulAvatar('horus', src);
      prefetchGratefulAvatar('horus', src); // no duplicate download
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatch(/^\/api\/avatar\/agent\/horus\?v=1&state=grateful&play=\w+$/);
      markAgentGrateful('horus', 50);
      const play = agentGratefulPlay('horus');
      expect(play && gratefulAvatarUrl(src, play)).toBe(calls[0]);
      prefetchGratefulAvatar('horus', src); // ready for the next «gracias»
      expect(calls).toHaveLength(2);
      expect(calls[1]).not.toBe(calls[0]);
      expect(gratefulAvatarUrl('/api/chat/agents/nova/avatar?v=9', 'x')).toBeNull(); // photos: CSS badge
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('Gratitude celebration · thumbs-up alternative placement', () => {
  it('sits above the composer box border', async () => {
    const { composerClearance } = await import('../gratitude-burst');
    expect(composerClearance({ x: 0, y: 800, boxTop: 760 })).toBe(50); // 40 to the border + 10 gap
    expect(composerClearance({ x: 0, y: 800 })).toBeGreaterThanOrEqual(40);
  });
});
