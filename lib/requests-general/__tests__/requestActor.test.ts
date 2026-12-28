import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ resolveSessionUser: vi.fn(), canOpen: vi.fn(), query: vi.fn(), input: vi.fn() }));

vi.mock('../../chat/http', () => ({ resolveSessionUser: m.resolveSessionUser }));
vi.mock('../../mssqlPool', () => ({ sql: { Int: 'INT', NVarChar: () => 'NVARCHAR' } }));
vi.mock('../../pharmacovigilance/access', () => ({ canOpenRequestOutsideModule: m.canOpen }));

import {
  MSG_CANNOT_NOTE,
  MSG_CANNOT_UPDATE,
  authorizeRequestAction,
  canAddRequestNote,
  canUpdateRequest,
  isOwnOpenAuthorization,
  type RequestRoles,
} from '../requestActor';

const NONE: RequestRoles = {
  isAdmin: false,
  isRequester: false,
  isAssignee: false,
  isProcessOwner: false,
  hasTask: false,
  isTaskCandidate: false,
  isPoolAuthorizer: false,
  isLastExecutor: false,
  isViewer: false,
  isPreparer: false,
  isValidator: false,
  hasGeneralList: false,
  leadsTaskTeam: false,
  isPaymentScheduler: false,
  decidedPayment: false,
};
const roles = (...names: (keyof RequestRoles)[]): RequestRoles => ({
  ...NONE,
  ...Object.fromEntries(names.map((n) => [n, true])),
});
const change = (currentStatus: number, nextStatus: number, nextProcess: number | null = 10) => ({
  currentStatus,
  nextStatus,
  currentProcess: 10,
  nextProcess,
});

describe('canUpdateRequest', () => {
  it.each([2, 3, 7, 1])('lets the process owner, the assignee and an admin save status %i', (next) => {
    expect(canUpdateRequest(roles('isProcessOwner'), change(1, next))).toBe(true);
    expect(canUpdateRequest(roles('isAssignee'), change(1, next))).toBe(true);
    expect(canUpdateRequest(roles('isAdmin'), change(1, next))).toBe(true);
  });

  it('lets the requester close only as owner of the process', () => {
    expect(canUpdateRequest(roles('isRequester'), change(1, 2))).toBe(false);
    expect(canUpdateRequest(roles('isRequester', 'isAdmin'), change(1, 2))).toBe(false);
    expect(canUpdateRequest(roles('isRequester', 'isProcessOwner'), change(1, 2))).toBe(true);
  });

  it('lets the requester reopen a returned request, and nothing else', () => {
    expect(canUpdateRequest(roles('isRequester'), change(7, 1))).toBe(true);
    expect(canUpdateRequest(roles('isRequester'), change(7, 2))).toBe(false);
    expect(canUpdateRequest(roles('isRequester'), change(2, 1))).toBe(false);
    expect(canUpdateRequest(roles('isRequester'), change(7, 1, 11))).toBe(false);
  });

  it('lets the payments board close after the payment decision, without moving the process', () => {
    const scheduler = roles('isPaymentScheduler', 'decidedPayment', 'hasTask');
    expect(canUpdateRequest(scheduler, change(1, 2, null))).toBe(true);
    expect(canUpdateRequest(scheduler, change(1, 3, null))).toBe(true);
    expect(canUpdateRequest(scheduler, change(1, 7, null))).toBe(false);
    expect(canUpdateRequest(scheduler, change(1, 2, 11))).toBe(false);
    expect(canUpdateRequest(roles('isPaymentScheduler'), change(1, 2, null))).toBe(false);
  });

  it.each([
    'hasTask', 'isTaskCandidate', 'isPoolAuthorizer', 'isLastExecutor', 'isViewer', 'isPreparer', 'isValidator',
    'hasGeneralList', 'leadsTaskTeam',
  ] as const)('%s alone does not close, return or reopen', (role) => {
    for (const next of [1, 2, 3, 7]) expect(canUpdateRequest(roles(role), change(1, next))).toBe(false);
  });
});

describe('canAddRequestNote', () => {
  it.each(Object.keys(NONE) as (keyof RequestRoles)[])('%s can write a note', (role) => {
    expect(canAddRequestNote(roles(role))).toBe(true);
  });

  it('needs a role on the request, or the module of a vigilance request', () => {
    expect(canAddRequestNote(NONE)).toBe(false);
    expect(canAddRequestNote(NONE, true)).toBe(true);
  });
});

describe('isOwnOpenAuthorization', () => {
  const task = { is_authorization: true, id_assigned: 'u1', id_status: 4 };
  it('is true only for an open authorization of the signed-in person', () => {
    expect(isOwnOpenAuthorization(task, 'u1')).toBe(true);
    expect(isOwnOpenAuthorization(task, 'u2')).toBe(false);
    expect(isOwnOpenAuthorization(task, undefined)).toBe(false);
    expect(isOwnOpenAuthorization({ ...task, id_assigned: null }, 'u1')).toBe(false);
    expect(isOwnOpenAuthorization({ ...task, is_authorization: 0 }, 'u1')).toBe(false);
    expect(isOwnOpenAuthorization({ ...task, id_status: 2 }, 'u1')).toBe(false);
    expect(isOwnOpenAuthorization({ ...task, id_status: 3 }, 'u1')).toBe(false);
  });
});

describe('authorizeRequestAction', () => {
  const pool = { request: () => ({ input: m.input, query: m.query }) };
  const note = { kind: 'note' } as const;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    for (const fn of Object.values(m)) fn.mockReset();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    m.resolveSessionUser.mockResolvedValue({ id: 'u1', email: 'ana@example.com' });
    m.canOpen.mockResolvedValue(true);
    m.query.mockResolvedValue({ recordset: [{ status_req: 1, id_process_category: 10, module_key: null, isProcessOwner: 1 }] });
  });

  it('answers 401 without a session and does not query', async () => {
    m.resolveSessionUser.mockResolvedValue(null);
    expect(await authorizeRequestAction(pool, { requestId: 5, action: note })).toMatchObject({ ok: false, status: 401 });
    expect(m.query).not.toHaveBeenCalled();
  });

  it('loads the roles of the session person, whatever id the client sends', async () => {
    const r = await authorizeRequestAction(pool, { requestId: 5, action: note, claimedUserId: 'u9' });
    expect(r).toEqual({ ok: true, userId: 'u1' });
    expect(m.input).toHaveBeenCalledWith('userId', 'NVARCHAR', 'u1');
    expect(m.input.mock.calls.flat()).not.toContain('u9');
  });

  it('answers 403 in Spanish and logs the refusal', async () => {
    m.query.mockResolvedValue({ recordset: [{ status_req: 1, id_process_category: 10, module_key: null }] });
    expect(await authorizeRequestAction(pool, { requestId: 5, action: note })).toEqual({
      ok: false,
      status: 403,
      error: MSG_CANNOT_NOTE,
    });
    const update = { kind: 'update', status: 2, processCategory: 10 } as const;
    expect(await authorizeRequestAction(pool, { requestId: 5, action: update })).toEqual({
      ok: false,
      status: 403,
      error: MSG_CANNOT_UPDATE,
    });
    expect(warn).toHaveBeenCalledWith('[request-actor] refused', expect.objectContaining({ requestId: 5, userId: 'u1' }));
  });

  it('answers 404 for an unknown request and 400 for an invalid id', async () => {
    m.query.mockResolvedValue({ recordset: [] });
    expect(await authorizeRequestAction(pool, { requestId: 5, action: note })).toMatchObject({ status: 404 });
    expect(await authorizeRequestAction(pool, { requestId: 'x', action: note })).toMatchObject({ status: 400 });
  });

  it('applies the module rule to vigilance requests', async () => {
    m.query.mockResolvedValue({
      recordset: [{ status_req: 1, id_process_category: 10, module_key: 'pharmacovigilance', isAdmin: 1 }],
    });
    m.canOpen.mockResolvedValue(false);
    expect(await authorizeRequestAction(pool, { requestId: 5, action: note })).toMatchObject({ status: 403 });
    m.canOpen.mockResolvedValue(true);
    expect(await authorizeRequestAction(pool, { requestId: 5, action: note })).toMatchObject({ ok: true });
  });
});
