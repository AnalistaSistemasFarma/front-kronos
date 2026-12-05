import { describe, expect, it } from 'vitest';
import { composeAvatarSvg, sugerenciaParaAgente } from '../compose';
import { composeAvatarStateSvg, configForState } from '../state-versions';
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

  it('grateful: formal thumbs-up prop that pops in once; usual face, no blush, no hearts', () => {
    expect(configForState(base, 'grateful')).toEqual(base); // same eyes and mouth
    const svg = composeAvatarStateSvg(base, 'grateful');
    expect(svg).toContain('animation: as-thumb'); // the thumbs-up pops in…
    expect(svg).toMatch(/as-thumb[^"]*both/); // …and holds (no infinite loop)
    expect(svg).not.toMatch(/as-thumb[^"]*infinite/);
    expect(svg).not.toMatch(/as-heart|#ff7a93|#ff8fa3|matrix\(1 0 0 -1/); // no hearts, blush or flipped eyes
    expect(avatarUrlWithState('/api/avatar/agent/horus?v=1', 'grateful')).toBe('/api/avatar/agent/horus?v=1&state=grateful');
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
