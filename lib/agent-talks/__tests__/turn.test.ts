import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ message: vi.fn(), profile: vi.fn(), admin: vi.fn(), recordings: vi.fn() }));
vi.mock('../../prisma', () => ({ prisma: { chatMessage: { findFirst: m.message }, agentProfile: { findFirst: m.profile }, meetingRecording: { count: m.recordings } } }));
vi.mock('../../agent-controls/access', () => ({ getAgentControlsAccess: m.admin }));

import { mayChangeOwner } from '../owner';
import { isCurrentMessage, textOfPerson } from '../turn';

beforeEach(() => { vi.resetAllMocks(); vi.stubEnv('AGENT_TALKS', 'on'); vi.stubEnv('AGENT_TALKS_PROTECTED', 'boss'); });

describe('isCurrentMessage', () => {
  const now = new Date('2030-01-10T12:00:00Z');
  const minutesAgo = (n: number) => ({ created_at: new Date(now.getTime() - n * 60_000) });
  it('accepts a recent message, or an old one with nothing after it', async () => {
    m.message.mockResolvedValueOnce(minutesAgo(14));
    expect(await isCurrentMessage(3, 4, now)).toBe(true);
    m.message.mockResolvedValueOnce(minutesAgo(60)).mockResolvedValueOnce(null);
    expect(await isCurrentMessage(3, 4, now)).toBe(true);
  });
  it('refuses an old message with another one after it, and one that is not of a person in that conversation', async () => {
    m.message.mockResolvedValueOnce(minutesAgo(16)).mockResolvedValueOnce({ id: 5 });
    expect(await isCurrentMessage(3, 4, now)).toBe(false);
    m.message.mockResolvedValueOnce(null);
    expect(await isCurrentMessage(3, 4, now)).toBe(false);
    expect(m.message.mock.calls[0][0].where).toMatchObject({ id: 4, id_conversation: 3, role: 'user' });
  });
});

describe('textOfPerson', () => {
  const now = new Date('2030-01-10T12:00:00Z');
  const body = async (text: string, recordings = 0) => {
    m.message.mockResolvedValueOnce({ created_at: now }).mockResolvedValueOnce({ body: text });
    m.recordings.mockResolvedValue(recordings);
    return textOfPerson(3, 4, now);
  };
  it('gives the words of the person, never the text of a recording', async () => {
    expect(await body('Dígale a Boss que ya llegó')).toBe('Dígale a Boss que ya llegó');
    expect(await body('Dígale a Boss que ya llegó', 1)).toBeNull();
    expect(await body('🎙️ **Transcripción de la reunión: Comité** dígale a Boss')).toBeNull();
  });
  it('gives nothing for a message that is not the current one', async () => {
    m.message.mockResolvedValueOnce(null);
    expect(await textOfPerson(3, 4, now)).toBeNull();
  });
});

describe('mayChangeOwner', () => {
  it('leaves the owner to an administrator while the feature is on', async () => {
    m.profile.mockResolvedValue({ owner_email: 'One@example.com' });
    m.admin.mockResolvedValue({ canManage: false });
    expect(await mayChangeOwner('other', 'one@example.com', 'x@example.com')).toBe(true);
    expect(await mayChangeOwner('other', 'two@example.com', 'x@example.com')).toBe(false);
    expect(await mayChangeOwner('other', null, 'x@example.com')).toBe(false);
    m.admin.mockResolvedValue({ canManage: true });
    expect(await mayChangeOwner('other', 'two@example.com', 'x@example.com')).toBe(true);
  });
  it('changes nothing while it is off', async () => {
    vi.stubEnv('AGENT_TALKS', '');
    expect(await mayChangeOwner('other', 'two@example.com', 'x@example.com')).toBe(true);
    expect(m.profile).not.toHaveBeenCalled();
  });
});
