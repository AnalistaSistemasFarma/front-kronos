import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The leader of the flow edits the validators of a PDF: real review.ts, simulated database. */
const h = vi.hoisted(() => ({
  bag: { documents: {} } as { documents: Record<string, unknown> },
  leader: true,
  locked: false,
  notified: [] as string[],
  opened: [] as string[],
  closed: [] as string[],
}));

vi.mock('server-only', () => ({}));
vi.mock('../service', () => ({
  assertUserIsOrionDocumentPreparer: vi.fn(async () => {
    throw Object.assign(new Error('Sin permiso de preparar'), { status: 403 });
  }),
  buildNextVersionBaseState: vi.fn(),
  getRequestOrionContext: vi.fn(async () => ({ requester_email: 'ela@x.com', subject_request: 'Contrato' })),
  insertRequestNote: vi.fn(async () => {}),
  isOrionRequestWorkflowLocked: vi.fn(async () => h.locked),
  loadOrionFormBagEnsured: vi.fn(async () => ({ field: { id_form_field: 1 }, bag: structuredClone(h.bag) })),
  replaceSynerlinkAttachmentContent: vi.fn(),
  upsertOrionFormBag: vi.fn(async (_p: unknown, _r: number, _f: number, bag: typeof h.bag) => {
    h.bag = structuredClone(bag);
  }),
  userIsOrionFlowSignatureResponsible: vi.fn(async () => false),
  userCanManageOrionRequest: vi.fn(async () => false),
}));
vi.mock('../internalTasks', () => ({ isRequestClosedForOrion: vi.fn(async () => false) }));
vi.mock('../documentEvents', () => ({ fireAndForgetOrionDocumentEvent: vi.fn(), isMissingTableError: () => false }));
vi.mock('../../notifications.js', () => ({
  createAndSendNotifications: vi.fn(async (to: string[]) => {
    h.notified.push(...to);
  }),
}));
vi.mock('../../notificationEvents.js', () => ({ buildAppUrl: (p: string) => p }));

import { editOrionReviewValidators, getOrionReviewInfo } from '../review';

/** Answers each query of review.ts by the table it reads or writes. */
const pool = {
  request() {
    const inputs: Record<string, unknown> = {};
    const api = {
      input(name: string, _type: unknown, value: unknown) {
        inputs[name] = value;
        return api;
      },
      async query(text: string) {
        if (text.includes('validators_process_category')) {
          return {
            recordset: ['ana', 'beto', 'caro'].map((n) => ({ id_validator: `u-${n}`, email: `${n}@x.com`, name: n })),
          };
        }
        if (text.includes('user_process_category_request_general')) return { recordset: h.leader ? [{ ok: 1 }] : [] };
        if (text.includes('INSERT INTO task_request_general')) {
          h.opened.push(String(inputs.id_user));
          return { recordset: [{ id: 90 }] };
        }
        if (text.includes('@only_user')) {
          h.closed.push(String(inputs.only_user));
          return { recordset: [] };
        }
        if (text.includes('UPDATE task_request_general') || text.includes('FROM task_request_general')) return { recordset: [] };
        return { recordset: [{ id: 7, id_process_category: 5 }] };
      },
    };
    return api;
  },
} as never;

const FILE = 'f-pdf';
const leader = { userId: 'u-leader', email: 'leader@x.com', name: 'Leo' };
const approval = (name: string, order: number, decision: string) => ({
  userId: `u-${name}`,
  email: `${name}@x.com`,
  name,
  order,
  decision,
});
function setDocument(reviewStatus: string, approvals: unknown[], extra: Record<string, unknown> = {}, source: string | null = null) {
  h.bag = {
    documents: {
      [FILE]: {
        fileId: FILE,
        fileName: 'Contrato.pdf',
        signatureIntent: 'sign',
        status: 'BORRADOR',
        versionLabel: 'v1.0',
        review: { status: reviewStatus, approvals, versionLabel: 'v1.0', approvedAt: '2026-12-20T10:00:00Z', source },
        ...extra,
      },
    },
  };
}
const review = () =>
  (h.bag.documents[FILE] as { review: { status: string; source: string | null; approvals: Array<{ email: string; decision: string }> } }).review;
const edit = (validatorIds: string[], actor = leader) =>
  editOrionReviewValidators(pool, { requestId: 9, fileId: FILE, validatorIds, actor, isAdmin: false });

beforeEach(() => {
  h.leader = true;
  h.locked = false;
  h.notified = [];
  h.opened = [];
  h.closed = [];
});

describe('leader edits the validators of a PDF', () => {
  it('approved PDF: reopens the validation and only the added person is notified', async () => {
    setDocument('APROBADO', [approval('ana', 1, 'APROBADO'), approval('beto', 2, 'APROBADO')], {}, 'word');
    await edit(['u-ana', 'u-beto', 'u-caro']);
    expect(review()).toMatchObject({ status: 'EN_VALIDACION', approvedAt: null });
    expect(review().approvals.map((a) => a.decision)).toEqual(['APROBADO', 'APROBADO', 'PENDIENTE']);
    // It no longer inherits the validation of the Word: a correction asked by Caro is reviewed.
    expect(review().source ?? null).toBeNull();
    expect(h.opened).toEqual(['u-caro']);
    expect(h.notified).toEqual(['caro@x.com']);
  });

  it('in validation: the current turn stays and nobody is notified until the new turn', async () => {
    setDocument('EN_VALIDACION', [approval('ana', 1, 'APROBADO'), approval('beto', 2, 'PENDIENTE')]);
    await edit(['u-ana', 'u-beto', 'u-caro']);
    expect(h.opened).toEqual([]);
    expect(h.closed).toEqual([]);
    expect(h.notified).toEqual([]);
  });

  it('removing the current turn closes that task and moves to the next one', async () => {
    setDocument('EN_VALIDACION', [approval('ana', 1, 'PENDIENTE'), approval('beto', 2, 'PENDIENTE')]);
    await edit(['u-beto']);
    expect(h.closed).toEqual(['u-ana']);
    expect(h.opened).toEqual(['u-beto']);
  });

  it('a returned PDF stays returned: the corrected version is still required', async () => {
    setDocument('DEVUELTO_CORRECCION', [approval('ana', 1, 'DEVUELTO')]);
    await edit(['u-ana', 'u-caro']);
    expect(review().status).toBe('DEVUELTO_CORRECCION');
    expect(h.opened).toEqual([]);
  });

  it('keeps a validator who is no longer enabled in the flow', async () => {
    setDocument('APROBADO', [approval('dora', 1, 'APROBADO')]);
    await edit(['u-dora', 'u-caro']);
    expect(review().approvals.map((a) => [a.email, a.decision])).toEqual([
      ['dora@x.com', 'APROBADO'],
      ['caro@x.com', 'PENDIENTE'],
    ]);
  });

  it('refuses in signing, with the request closed and for people outside the flow', async () => {
    const approved = [approval('ana', 1, 'APROBADO')];
    setDocument('APROBADO', approved, { status: 'PENDIENTE_FIRMA' });
    await expect(edit(['u-ana', 'u-caro'])).rejects.toMatchObject({ status: 409 });
    setDocument('APROBADO', approved);
    await expect(edit(['u-ana', 'u-stranger'])).rejects.toMatchObject({ status: 422 });
    h.locked = true;
    await expect(edit(['u-ana', 'u-caro'])).rejects.toMatchObject({ status: 403 });
  });

  it('refuses whoever neither prepares nor leads the flow', async () => {
    h.leader = false;
    setDocument('APROBADO', [approval('ana', 1, 'APROBADO')]);
    await expect(edit(['u-ana', 'u-caro'])).rejects.toMatchObject({ status: 403 });
    const info = await getOrionReviewInfo(pool, { requestId: 9, fileId: FILE, actor: leader, isAdmin: false });
    expect(info.canEditValidators).toBe(false);
  });

  it('offers the button to the leader without the preparer actions', async () => {
    setDocument('APROBADO', [approval('ana', 1, 'APROBADO')]);
    const info = await getOrionReviewInfo(pool, { requestId: 9, fileId: FILE, actor: leader, isAdmin: false });
    expect(info).toMatchObject({ canEditValidators: true, canSubmit: false, canUploadCorrection: false });
  });
});
