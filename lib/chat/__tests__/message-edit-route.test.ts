import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Edit / delete of my own chat messages (2026-12-03) — server side with a mocked database:
 *   - the route requires the thread gate, project write access, and the AUTHOR;
 *   - before delivery: edit overwrites the body, delete marks pending deliveries as done;
 *   - after delivery: a notice is posted only for the agents that had the original;
 *   - the history row keeps the previous text; a missing table answers 503.
 */
const h = vi.hoisted(() => ({
  guard: vi.fn(),
  msgFindUnique: vi.fn(),
  msgFindMany: vi.fn(),
  msgUpdateMany: vi.fn(),
  msgCreate: vi.fn(),
  deliveryUpdateMany: vi.fn(),
  editFindMany: vi.fn(),
  editFindFirst: vi.fn(),
  editCreate: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('../../../app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../message-extras', () => ({ conExtras: vi.fn(async (m: unknown) => m) }));
vi.mock('../../prisma', () => {
  const tx = {
    chatMessage: { updateMany: h.msgUpdateMany, create: h.msgCreate },
    chatMessageDelivery: { updateMany: h.deliveryUpdateMany },
    chatMessageEdit: { create: h.editCreate },
  };
  return {
    prisma: {
      chatMessage: { findUnique: h.msgFindUnique, findMany: h.msgFindMany },
      chatMessageEdit: { findMany: h.editFindMany, findFirst: h.editFindFirst, create: h.editCreate },
      $transaction: vi.fn(async (fn: (t: unknown) => unknown) => fn(tx)),
    },
  };
});
vi.mock('../http', async (importOriginal) => {
  const real = await importOriginal<typeof import('../http')>();
  return { ...real, guardConversation: h.guard };
});

import { NextRequest } from 'next/server';
import { DELETE, PATCH } from '../../../app/api/chat/conversations/[id]/messages/[messageId]/route';
import { changedMessageIds, deletedMessageIds, deletedMessageIdsStrict, editInfoFor, editTableMissing } from '../message-edit';
import { DELETE_NOTICE_TEXT } from '../message-edit-rules';

const P2021 = Object.assign(new Error('The table `dbo.chat_message_edit` does not exist'), { code: 'P2021' });

const user = { id: 'me', email: 'me@x.com', name: 'Me' };
const guardOk = (kind: string, extra: Record<string, unknown> = {}) => ({
  user,
  conversationId: 12,
  kind,
  idAgent: 5,
  projectWritable: { ok: true },
  ...extra,
});

const row = (over: Record<string, unknown> = {}) => ({
  id: 345,
  id_conversation: 12,
  role: 'user',
  body: 'hola',
  id_user_author: 'me',
  event_type: null,
  created_at: new Date(),
  delivered_at: null,
  deliveries: [],
  media: null,
  conversation: { kind: 'direct', id_user: 'me' },
  ...over,
});

const ctx = (id = '12', messageId = '345') => ({ params: Promise.resolve({ id, messageId }) });
const patch = (body: unknown) =>
  new NextRequest('http://localhost/api/chat/conversations/12/messages/345', {
    method: 'PATCH',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
const del = () =>
  new NextRequest('http://localhost/api/chat/conversations/12/messages/345', { method: 'DELETE', body: '{}' });

beforeEach(() => {
  for (const f of Object.values(h)) f.mockReset();
  h.editFindMany.mockResolvedValue([]);
  h.msgUpdateMany.mockResolvedValue({ count: 1 });
  h.deliveryUpdateMany.mockResolvedValue({ count: 0 });
  h.msgCreate.mockResolvedValue({ id: 400 });
  h.editCreate.mockResolvedValue({});
  h.msgFindMany.mockResolvedValue([]);
});

describe('route gate', () => {
  it('no session / not a member: the gate answer as is', async () => {
    const { NextResponse } = await import('next/server');
    h.guard.mockResolvedValue({ response: NextResponse.json({ error: 'x' }, { status: 404 }) });
    expect((await PATCH(patch({ body: 'x' }), ctx())).status).toBe(404);
    expect(h.msgFindUnique).not.toHaveBeenCalled();
  });

  it('a project reader cannot change anything', async () => {
    h.guard.mockResolvedValue(guardOk('project', { projectWritable: { ok: false, motivo: 'Solo lectura.' } }));
    expect((await DELETE(del(), ctx())).status).toBe(403);
  });

  it('invalid ids and empty text are rejected', async () => {
    h.guard.mockResolvedValue(guardOk('direct'));
    expect((await PATCH(patch({ body: 'x' }), ctx('12', 'abc'))).status).toBe(400);
    expect((await PATCH(patch({ body: '   ' }), ctx())).status).toBe(400);
  });

  it('message of another conversation: 404', async () => {
    h.guard.mockResolvedValue(guardOk('direct'));
    h.msgFindUnique.mockResolvedValue(row({ id_conversation: 99 }));
    expect((await PATCH(patch({ body: 'nuevo' }), ctx())).status).toBe(404);
  });

  it('someone else’s message or an agent message: 403, nothing written', async () => {
    h.guard.mockResolvedValue(guardOk('group'));
    h.msgFindUnique.mockResolvedValue(row({ id_user_author: 'other', conversation: { kind: 'group', id_user: 'x' } }));
    expect((await PATCH(patch({ body: 'nuevo' }), ctx())).status).toBe(403);
    h.msgFindUnique.mockResolvedValue(row({ role: 'agent', id_user_author: null }));
    expect((await DELETE(del(), ctx())).status).toBe(403);
    expect(h.msgUpdateMany).not.toHaveBeenCalled();
    expect(h.editCreate).not.toHaveBeenCalled();
  });

  it('missing table: 503 and the chat is untouched', async () => {
    h.guard.mockResolvedValue(guardOk('direct'));
    h.msgFindUnique.mockResolvedValue(row());
    h.editFindMany.mockRejectedValue(P2021);
    expect((await PATCH(patch({ body: 'nuevo' }), ctx())).status).toBe(503);
    expect(h.msgUpdateMany).not.toHaveBeenCalled();
  });
});

describe('before delivery', () => {
  it('edit overwrites the body, keeps the previous text, posts no notice', async () => {
    h.guard.mockResolvedValue(guardOk('direct'));
    h.msgFindUnique.mockResolvedValue(row());
    const res = await PATCH(patch({ body: 'nuevo texto' }), ctx());
    expect(res.status).toBe(200);
    expect(h.msgUpdateMany).toHaveBeenCalledWith({ where: { id: 345, body: 'hola' }, data: { body: 'nuevo texto' } });
    expect(h.msgCreate).not.toHaveBeenCalled();
    expect(h.editCreate.mock.calls[0][0].data).toMatchObject({
      id_message: 345,
      id_conversation: 12,
      action: 'edit',
      previous_text: 'hola',
      new_text: 'nuevo texto',
      edited_by: 'me',
      id_notice_message: null,
    });
  });

  it('delete empties the body and marks the pending deliveries so it is never delivered', async () => {
    h.guard.mockResolvedValue(guardOk('direct'));
    h.msgFindUnique.mockResolvedValue(row());
    expect((await DELETE(del(), ctx())).status).toBe(200);
    const update = h.msgUpdateMany.mock.calls[0][0];
    expect(update.data.body).toBe('');
    expect(update.data.delivered_at).toBeInstanceOf(Date);
    expect(h.deliveryUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id_message: 345, delivered_at: null } })
    );
    expect(h.msgCreate).not.toHaveBeenCalled();
    expect(h.editCreate.mock.calls[0][0].data).toMatchObject({ action: 'delete', previous_text: 'hola', new_text: null });
  });

  it('same text: nothing is written', async () => {
    h.guard.mockResolvedValue(guardOk('direct'));
    h.msgFindUnique.mockResolvedValue(row());
    expect((await PATCH(patch({ body: 'hola' }), ctx())).status).toBe(200);
    expect(h.msgUpdateMany).not.toHaveBeenCalled();
  });

  it('concurrent change (body moved): 409', async () => {
    h.guard.mockResolvedValue(guardOk('direct'));
    h.msgFindUnique.mockResolvedValue(row());
    h.msgUpdateMany.mockResolvedValue({ count: 0 });
    expect((await PATCH(patch({ body: 'otro' }), ctx())).status).toBe(409);
    expect(h.editCreate).not.toHaveBeenCalled();
  });

  it('already deleted: 409', async () => {
    h.guard.mockResolvedValue(guardOk('direct'));
    h.msgFindUnique.mockResolvedValue(row());
    h.editFindMany.mockResolvedValue([{ id_message: 345, action: 'delete', id_notice_message: null }]);
    expect((await DELETE(del(), ctx())).status).toBe(409);
  });
});

describe('after delivery: notice for the agents that had it', () => {
  it('direct thread: notice for the thread agent with the new text, quoting the original', async () => {
    h.guard.mockResolvedValue(guardOk('direct'));
    h.msgFindUnique.mockResolvedValue(row({ delivered_at: new Date() }));
    expect((await PATCH(patch({ body: 'corregido' }), ctx())).status).toBe(200);
    const data = h.msgCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({
      id_conversation: 12,
      role: 'user',
      id_user_author: 'me',
      body: '[Aviso automático] El usuario editó su mensaje: corregido',
      id_reply_to: 345,
    });
    expect(data.delivered_at).toBeUndefined();
    expect(h.editCreate.mock.calls[0][0].data.id_notice_message).toBe(400);
  });

  it('group: only the mentioned agents that had received it', async () => {
    h.guard.mockResolvedValue(guardOk('group'));
    h.msgFindUnique.mockResolvedValue(
      row({
        conversation: { kind: 'group', id_user: 'owner' },
        deliveries: [
          { id_agent: 3, delivered_at: new Date() },
          { id_agent: 4, delivered_at: null },
        ],
      })
    );
    expect((await DELETE(del(), ctx())).status).toBe(200);
    const data = h.msgCreate.mock.calls[0][0].data;
    expect(data.body).toBe(DELETE_NOTICE_TEXT);
    expect(data.deliveries).toEqual({ create: [{ id_agent: 3 }] });
    // Agent 4 never had it: its pending row is closed, so it never receives the deleted message.
    expect(h.deliveryUpdateMany).toHaveBeenCalled();
  });

  it('project: mentioned agent had it but the main agent did not → notice born delivered for the main one', async () => {
    h.guard.mockResolvedValue(guardOk('project'));
    h.msgFindUnique.mockResolvedValue(
      row({ conversation: { kind: 'project', id_user: 'owner' }, deliveries: [{ id_agent: 8, delivered_at: new Date() }] })
    );
    expect((await PATCH(patch({ body: 'v2' }), ctx())).status).toBe(200);
    const data = h.msgCreate.mock.calls[0][0].data;
    expect(data.delivered_at).toBeInstanceOf(Date);
    expect(data.deliveries).toEqual({ create: [{ id_agent: 8 }] });
  });
});

describe('reads for the interface', () => {
  it('markers: edited, deleted (wins over edited) and notices', async () => {
    const t = new Date('2026-12-03T17:00:00Z');
    h.editFindMany.mockResolvedValue([
      { id: 1, id_message: 1, action: 'edit', edited_at: t, id_notice_message: 9 },
      { id: 2, id_message: 2, action: 'edit', edited_at: t, id_notice_message: null },
      { id: 3, id_message: 2, action: 'delete', edited_at: t, id_notice_message: null },
    ]);
    const info = await editInfoFor([1, 2, 9]);
    expect(info.editedAt.get(1)).toBe(t.toISOString());
    expect(info.editedAt.has(2)).toBe(false);
    expect(info.deleted.has(2)).toBe(true);
    expect(info.noticeFor.get(9)).toBe(1);
  });

  it('missing table: empty markers, null cursor, no deleted ids', async () => {
    expect(editTableMissing(P2021)).toBe(true);
    expect(editTableMissing({ number: 208 })).toBe(true);
    expect(editTableMissing(new Error('timeout'))).toBe(false);
    h.editFindMany.mockRejectedValue(P2021);
    h.editFindFirst.mockRejectedValue(P2021);
    expect((await editInfoFor([1])).deleted.size).toBe(0);
    expect(await deletedMessageIds([1])).toEqual(new Set());
    expect(await changedMessageIds(12, 5)).toBeNull();
  });

  it('strict deleted check: a failed read throws; a missing table means none', async () => {
    h.editFindMany.mockRejectedValue(P2021);
    expect(await deletedMessageIdsStrict([1])).toEqual(new Set());
    h.editFindMany.mockRejectedValue(new Error('timeout'));
    await expect(deletedMessageIdsStrict([1])).rejects.toThrow('timeout');
    h.editFindMany.mockResolvedValue([{ id_message: 1 }]);
    expect(await deletedMessageIdsStrict([1, 2])).toEqual(new Set([1]));
  });

  it('poll cursor: without a cursor only the current one; with one, the touched messages', async () => {
    h.editFindFirst.mockResolvedValue({ id: 20 });
    expect(await changedMessageIds(12, 0)).toEqual({ cursor: 20, ids: [] });
    expect(await changedMessageIds(12, 20)).toEqual({ cursor: 20, ids: [] });
    h.editFindMany.mockResolvedValue([{ id_message: 7 }, { id_message: 8 }, { id_message: 7 }]);
    expect(await changedMessageIds(12, 10)).toEqual({ cursor: 20, ids: [7, 8] });
  });
});
