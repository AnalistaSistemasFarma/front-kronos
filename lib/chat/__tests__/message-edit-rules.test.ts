import { describe, expect, it } from 'vitest';
import {
  DELETE_NOTICE_TEXT,
  checkMessageChange,
  editNoticeText,
  isOwnMessage,
  messageActions,
  messageChangeWindows,
  noticeLabel,
  noticeTargets,
  parseWindowMinutes,
  type ChangeContext,
  type ChangeableMessage,
} from '../message-edit-rules';

const now = new Date('2026-12-03T17:00:00Z');

const msg = (over: Partial<ChangeableMessage> = {}): ChangeableMessage => ({
  role: 'user',
  id_user_author: 'me',
  event_type: null,
  created_at: new Date('2026-12-03T16:00:00Z'),
  hasMedia: false,
  isVoiceNote: false,
  deleted: false,
  isNotice: false,
  ...over,
});

const ctx = (over: Partial<ChangeContext> = {}): ChangeContext => ({
  userId: 'me',
  conversationKind: 'group',
  conversationOwnerId: null,
  now,
  windows: { editMinutes: null, deleteMinutes: null },
  ...over,
});

describe('time windows (env)', () => {
  it('no limit by default: empty, missing, 0 or invalid', () => {
    expect(parseWindowMinutes(undefined)).toBeNull();
    expect(parseWindowMinutes('')).toBeNull();
    expect(parseWindowMinutes('0')).toBeNull();
    expect(parseWindowMinutes('-5')).toBeNull();
    expect(parseWindowMinutes('abc')).toBeNull();
    expect(parseWindowMinutes('15')).toBe(15);
    expect(messageChangeWindows({})).toEqual({ editMinutes: null, deleteMinutes: null });
    expect(
      messageChangeWindows({ CHAT_MESSAGE_EDIT_WINDOW_MINUTES: '15', CHAT_MESSAGE_DELETE_WINDOW_MINUTES: '60' })
    ).toEqual({ editMinutes: 15, deleteMinutes: 60 });
  });

  it('a configured window blocks older messages', () => {
    const old = msg({ created_at: new Date('2026-12-03T16:00:00Z') }); // 60 min ago
    expect(checkMessageChange('edit', old, ctx({ windows: { editMinutes: 15, deleteMinutes: null } }))).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(checkMessageChange('delete', old, ctx({ windows: { editMinutes: 15, deleteMinutes: null } }))).toEqual({ ok: true });
    expect(checkMessageChange('delete', old, ctx({ windows: { editMinutes: null, deleteMinutes: 30 } }))).toMatchObject({
      ok: false,
      status: 403,
    });
  });
});

describe('ownership', () => {
  it('only the author edits or deletes', () => {
    expect(checkMessageChange('edit', msg(), ctx())).toEqual({ ok: true });
    expect(checkMessageChange('edit', msg({ id_user_author: 'other' }), ctx())).toMatchObject({ ok: false, status: 403 });
    expect(checkMessageChange('delete', msg({ id_user_author: 'other' }), ctx())).toMatchObject({ ok: false, status: 403 });
  });

  it('agents messages and system notices are never editable', () => {
    expect(checkMessageChange('edit', msg({ role: 'agent', id_user_author: null }), ctx())).toMatchObject({ ok: false, status: 403 });
    expect(checkMessageChange('delete', msg({ role: 'system', id_user_author: null }), ctx())).toMatchObject({ ok: false });
    expect(checkMessageChange('delete', msg({ event_type: 'nudge' }), ctx())).toMatchObject({ ok: false });
    expect(checkMessageChange('edit', msg({ isNotice: true }), ctx())).toMatchObject({ ok: false });
  });

  it('old direct-thread rows without author belong to the thread owner only', () => {
    const row = { role: 'user', id_user_author: null };
    expect(isOwnMessage(row, { userId: 'me', conversationKind: 'direct', conversationOwnerId: 'me' })).toBe(true);
    expect(isOwnMessage(row, { userId: 'me', conversationKind: 'direct', conversationOwnerId: 'other' })).toBe(false);
    expect(isOwnMessage(row, { userId: 'me', conversationKind: 'group', conversationOwnerId: 'me' })).toBe(false);
  });
});

describe('content rules', () => {
  it('edit is text only; delete works on anything of mine', () => {
    expect(checkMessageChange('edit', msg({ hasMedia: true }), ctx())).toMatchObject({ ok: false, status: 400 });
    expect(checkMessageChange('edit', msg({ isVoiceNote: true }), ctx())).toMatchObject({ ok: false, status: 400 });
    expect(checkMessageChange('delete', msg({ hasMedia: true }), ctx())).toEqual({ ok: true });
  });

  it('a deleted message cannot be changed again', () => {
    expect(checkMessageChange('edit', msg({ deleted: true }), ctx())).toMatchObject({ ok: false, status: 409 });
    expect(checkMessageChange('delete', msg({ deleted: true }), ctx())).toMatchObject({ ok: false, status: 409 });
  });
});

describe('notices for agents', () => {
  it('nobody is told before delivery', () => {
    expect(noticeTargets({ conversationKind: 'direct', mainDelivered: false, deliveries: [] })).toEqual({ main: false, agents: [] });
    expect(
      noticeTargets({ conversationKind: 'group', mainDelivered: false, deliveries: [{ id_agent: 3, delivered: false }] })
    ).toEqual({ main: false, agents: [] });
  });

  it('after delivery: the thread agent (direct/project) and each mentioned agent that had it', () => {
    expect(noticeTargets({ conversationKind: 'direct', mainDelivered: true, deliveries: [] })).toEqual({ main: true, agents: [] });
    expect(
      noticeTargets({
        conversationKind: 'project',
        mainDelivered: true,
        deliveries: [
          { id_agent: 3, delivered: true },
          { id_agent: 4, delivered: false },
        ],
      })
    ).toEqual({ main: true, agents: [3] });
    // In a group chat_message.delivered_at is not used.
    expect(
      noticeTargets({ conversationKind: 'group', mainDelivered: true, deliveries: [{ id_agent: 7, delivered: true }] })
    ).toEqual({ main: false, agents: [7] });
  });

  it('notice texts and the line the interface paints', () => {
    expect(editNoticeText('nuevo')).toBe('[Aviso automático] El usuario editó su mensaje: nuevo');
    expect(noticeLabel(DELETE_NOTICE_TEXT)).toMatch(/eliminó/);
    expect(noticeLabel(editNoticeText('x'))).toMatch(/editó/);
  });
});

describe('interface menu rule', () => {
  const base = { id: 10, role: 'user', hasMedia: false, isVoiceNote: false };
  it('my saved text message: edit and delete', () => {
    expect(messageActions(base, true)).toEqual({ canEdit: true, canDelete: true });
  });
  it('not mine, pending, deleted, notices and agents: nothing', () => {
    expect(messageActions(base, false)).toEqual({ canEdit: false, canDelete: false });
    expect(messageActions({ ...base, pending: true }, true)).toEqual({ canEdit: false, canDelete: false });
    expect(messageActions({ ...base, deleted: true }, true)).toEqual({ canEdit: false, canDelete: false });
    expect(messageActions({ ...base, noticeFor: 3 }, true)).toEqual({ canEdit: false, canDelete: false });
    expect(messageActions({ ...base, role: 'agent' }, true)).toEqual({ canEdit: false, canDelete: false });
  });
  it('GIF/sticker/voice note: delete only', () => {
    expect(messageActions({ ...base, hasMedia: true }, true)).toEqual({ canEdit: false, canDelete: true });
    expect(messageActions({ ...base, isVoiceNote: true }, true)).toEqual({ canEdit: false, canDelete: true });
  });
});
