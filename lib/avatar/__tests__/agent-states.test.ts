import { describe, expect, it } from 'vitest';
import { composeAvatarSvg, sugerenciaParaAgente } from '../compose';
import { THUMB_ENTRY_MS, THUMB_EXIT_AT_MS, THUMB_EXIT_MS, THUMB_TIC_MS, composeAvatarStateSvg, configForState } from '../state-versions';
import { THUMB_SMALL_WEIGHT, thumbsUpShapes, thumbsUpSvg } from '../thumbs-up';
import { GRATEFUL_MS } from '../../chat/agent-grateful';
import { AVATAR_STATES, avatarStateFromStatus, avatarUrlWithState, parseAvatarState } from '../agent-states';

const base = sugerenciaParaAgente('Orus');

describe('Avatar states · where each one comes from', () => {
  it('thinking → thinking; with a drafting label → writing; tool → analyzing', () => {
    expect(avatarStateFromStatus({ state: 'thinking', label: '🧠 Pensando su respuesta…' })).toBe('thinking');
    expect(avatarStateFromStatus({ state: 'thinking', label: '✍️ Redactando la respuesta…' })).toBe('writing');
    expect(avatarStateFromStatus({ state: 'thinking', label: 'Escribiendo el informe' })).toBe('writing');
    expect(avatarStateFromStatus({ state: 'tool', label: 'Consultando SAP' })).toBe('analyzing');
    expect(avatarStateFromStatus({ state: 'idle' })).toBe('idle');
    expect(avatarStateFromStatus(null)).toBe('idle');
  });

  it('parseAvatarState only accepts the six states', () => {
    expect(AVATAR_STATES.map(parseAvatarState)).toEqual([...AVATAR_STATES]);
    expect(parseAvatarState('<script>')).toBeNull();
    expect(parseAvatarState(null)).toBeNull();
  });

  it('the state URL is only built for the Notion-style avatar', () => {
    expect(avatarUrlWithState('/api/avatar/agent/horus?v=1', 'thinking')).toBe('/api/avatar/agent/horus?v=1&state=thinking');
    expect(avatarUrlWithState('/api/avatar/agent/horus?v=1', 'idle')).toBe('/api/avatar/agent/horus?v=1');
    expect(avatarUrlWithState('/api/chat/agents/horus/avatar?v=9', 'thinking')).toBe('/api/chat/agents/horus/avatar?v=9');
  });
});

describe('Avatar states · the drawn versions', () => {
  it('idle is exactly the usual avatar', () => {
    expect(composeAvatarStateSvg(base, 'idle')).toBe(composeAvatarSvg(base));
  });

  it('each version is the same avatar with its eyes, mouth and animated prop', () => {
    for (const state of ['thinking', 'writing', 'analyzing', 'speaking', 'grateful'] as const) {
      const svg = composeAvatarStateSvg(base, state, { title: 'Orus' });
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg.trim().endsWith('</svg>')).toBe(true);
      expect(svg).toContain('@keyframes');
      expect(svg).toContain('prefers-reduced-motion');
      expect(svg).not.toMatch(/<script|on\w+=/i);
    }
  });

  it('analyzing adds glasses only when it has none; keeps its own', () => {
    expect(configForState({ ...base, glasses: null }, 'analyzing').glasses).toBe('variant05');
    expect(configForState({ ...base, glasses: 'variant02' }, 'analyzing').glasses).toBe('variant02');
  });

  it('grateful: approved line thumbs-up with entry, tic, hold (bob) and exit inside the ~3 s state', () => {
    expect(configForState(base, 'grateful')).toEqual(base); // same eyes and mouth
    const svg = composeAvatarStateSvg(base, 'grateful');
    expect(svg).toMatch(/animation: as-thumb-in 350ms cubic-bezier\(\.34, 1\.56, \.64, 1\) both/); // ease-out-back entry
    expect(svg).toContain('scale(.6)');
    expect(svg).toContain('scale(1.08)');
    // tic right after the entry: hand nudge + motion lines flicking on, staggered
    expect(svg).toMatch(/\.thumb-hand \{[^}]*animation: as-thumb-tic 300ms 350ms/);
    expect(svg).toContain('.thumb-accent__line--1 { animation-delay: 350ms }');
    expect(svg).toContain('.thumb-accent__line--3 { animation-delay: 450ms }');
    expect(svg).toMatch(/animation: as-thumb-bob 1\.1s 650ms ease-in-out infinite/); // gentle hold after the tic
    expect(THUMB_ENTRY_MS + THUMB_TIC_MS).toBe(650);
    expect(svg).toMatch(/animation: as-thumb-out 250ms 2350ms ease-in forwards/); // exit done by 2.6 s, inside the 3 s state
    expect(THUMB_EXIT_AT_MS + THUMB_EXIT_MS).toBeLessThanOrEqual(GRATEFUL_MS - 400); // margin for a slow image
    expect(THUMB_ENTRY_MS + THUMB_TIC_MS).toBeLessThan(THUMB_EXIT_AT_MS);
    expect(svg).toContain('fill="#fff"'); // white hand, reads over the avatar
    expect(svg.match(/class="thumb-accent__line /g)).toHaveLength(3); // three independent motion lines
    expect(svg).toContain('prefers-reduced-motion: reduce'); // static final frame
    expect(svg).not.toMatch(/as-heart|#ff7a93|#ff8fa3|matrix\(1 0 0 -1|#dcedf8/); // no hearts, blush, flipped eyes or old tint
  });

  it('the thumbs-up markup is static, small and shared (badge, avatar, full-screen)', () => {
    const svg = thumbsUpSvg();
    expect(svg.startsWith('<svg viewBox="0 0 200 200"')).toBe(true);
    expect(svg).not.toMatch(/<script|on\w+=/i);
    expect(svg.length).toBeLessThan(15_000);
    expect(svg).toContain(`stroke-width="${THUMB_SMALL_WEIGHT}"`); // heavier line at badge size
    expect(svg).toMatch(/<g class="thumb-hand">/);
    expect(thumbsUpShapes({ withAccent: false })).not.toContain('thumb-accent');
    expect(thumbsUpShapes({ weight: 0 })).not.toMatch(/fill-rule="evenodd" stroke=/); // no thickening at weight 0
  });

  it('versions keep the identity: head, hair, EYES and colors', () => {
    for (const state of AVATAR_STATES) {
      const c = configForState(base, state);
      expect(c.eyes).toBe(base.eyes);
      expect([c.head, c.hair, c.skinColor, c.hairColor, c.backgroundColor]).toEqual([
        base.head,
        base.hair,
        base.skinColor,
        base.hairColor,
        base.backgroundColor,
      ]);
    }
  });
});
