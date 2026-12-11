import { describe, expect, it } from 'vitest';
import { FOLLOWUP_WINDOW_MS, NOT_FOLLOWUP_WHERE, isAgentFollowup } from '../agent-followup';

const now = new Date('2026-12-04T22:30:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);

describe('isAgentFollowup', () => {
  it('a quick extra bubble of the same agent is a follow-up', () => {
    expect(isAgentFollowup({ role: 'agent', id_agent_author: 7, created_at: ago(20_000) }, 7, now)).toBe(true);
    expect(isAgentFollowup({ role: 'agent', id_agent_author: 7, created_at: ago(FOLLOWUP_WINDOW_MS) }, 7, now)).toBe(true);
  });
  it('the first answer after the person wrote is not', () => {
    expect(isAgentFollowup({ role: 'user', id_agent_author: null, created_at: ago(5_000) }, 7, now)).toBe(false);
    expect(isAgentFollowup(null, 7, now)).toBe(false);
  });
  it('another agent in between, or a late answer, notifies again', () => {
    expect(isAgentFollowup({ role: 'agent', id_agent_author: 8, created_at: ago(5_000) }, 7, now)).toBe(false);
    expect(isAgentFollowup({ role: 'agent', id_agent_author: 7, created_at: ago(FOLLOWUP_WINDOW_MS + 1) }, 7, now)).toBe(false);
  });
  it('the unread filter keeps NULL rows (OR, not NOT)', () => {
    expect(NOT_FOLLOWUP_WHERE).toEqual({ OR: [{ is_followup: null }, { is_followup: false }] });
  });
});
