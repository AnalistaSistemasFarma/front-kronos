import { beforeEach, describe, expect, it, vi } from 'vitest';

// Upload and ticket asset routes: who may use them, before anything is written.
const m = vi.hoisted(() => ({
  user: vi.fn(),
  authorizeRequest: vi.fn(),
  isOperator: vi.fn(),
  query: vi.fn(),
  token: vi.fn(),
  upload: vi.fn(),
}));
const db = vi.hoisted(() => {
  class Request {
    input() {
      return this;
    }
    query(text: string) {
      return m.query(text);
    }
  }
  class Transaction {
    begin = async () => undefined;
    commit = async () => undefined;
    rollback = async () => undefined;
  }
  const pool = { request: () => new Request() };
  return { Int: 'INT', Request, Transaction, pool, connect: async () => pool };
});

vi.mock('mssql', () => ({ default: db }));
vi.mock('../../../../dbconfig', () => ({ default: {} }));
vi.mock('../../../../lib/mssqlPool', () => ({ sql: db, withMssqlPool: (fn: (p: unknown) => unknown) => fn(db.pool) }));
vi.mock('../../../../lib/chat/http', () => ({ resolveSessionUser: m.user }));
vi.mock('../../../../lib/requests-general/requestActor', () => ({ authorizeRequestAction: m.authorizeRequest }));
vi.mock('../../../../lib/help-desk/access', () => ({ checkHelpDeskOperatorAccess: m.isOperator }));
vi.mock('../../../../lib/onedrive/root', () => ({ oneDriveRoot: () => 'ROOT' }));
vi.mock('../../../../components/microsoft-365/useGetMicrosoftToken', () => ({ useGetMicrosoftToken: m.token }));
vi.mock('../../../../lib/onedrive/graphFolderUpload', () => ({
  ensureOneDriveFolderPath: async () => 'folder',
  listOneDriveFolderFileNames: async () => new Set<string>(),
  uniqueOneDriveFileName: (name: string) => name,
  uploadFileToOneDriveFolder: m.upload,
}));

import { POST as uploadPOST } from '../upload-attachments/route';
import { POST as assetsPOST } from '../../help-desk/assets-assigned/create/route';

function upload(entityType: string, storagePath: string) {
  const form = new FormData();
  form.append('requestId', '5');
  form.append('entityType', entityType);
  form.append('storagePath', storagePath);
  form.append('files', new File(['content'], 'a.pdf', { type: 'application/pdf' }));
  return uploadPOST(new Request('http://x/api', { method: 'POST', body: form }));
}
const assets = (body: unknown) => assetsPOST(new Request('http://x/api', { method: 'POST', body: JSON.stringify(body) }));
let ticketStatus: number | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  ticketStatus = 1;
  m.user.mockResolvedValue({ id: 'u1', email: 'ana@example.com' });
  m.authorizeRequest.mockResolvedValue({ ok: true, userId: 'u1' });
  m.isOperator.mockResolvedValue(true);
  m.token.mockResolvedValue('token');
  m.upload.mockResolvedValue({ id: 'file', name: 'a.pdf', size: 7 });
  m.query.mockImplementation(async (text: string) => ({
    recordset: /FROM \[case\]/.test(text) && ticketStatus !== undefined ? [{ id_status_case: ticketStatus }] : [],
  }));
});

describe('POST upload-attachments', () => {
  it('uploads to a request with the attachment rule', async () => {
    expect((await upload('Request', 'SG')).status).toBe(200);
    expect(m.authorizeRequest).toHaveBeenCalledWith(db.pool, { requestId: 5, action: { kind: 'attachment' } });
    expect(m.upload).toHaveBeenCalledTimes(1);
  });

  it.each([403, 409])('returns the %i answer of the rule and uploads nothing', async (status) => {
    m.authorizeRequest.mockResolvedValue({ ok: false, status, error: 'No' });
    expect((await upload('Request', 'SG')).status).toBe(status);
    expect(m.upload).not.toHaveBeenCalled();
  });

  it('accepts only the folder of each type', async () => {
    expect((await upload('Request', 'MA')).status).toBe(400);
    expect((await upload('Ticket', 'SG')).status).toBe(400);
    expect((await upload('constructor', 'SG')).status).toBe(400);
    expect(m.upload).not.toHaveBeenCalled();
  });

  it('uploads to an open ticket for technicians', async () => {
    expect((await upload('Ticket', 'MA')).status).toBe(200);
    m.isOperator.mockResolvedValue(false);
    expect((await upload('Ticket', 'MA')).status).toBe(403);
    m.user.mockResolvedValue(null);
    expect((await upload('Ticket', 'MA')).status).toBe(401);
    expect(m.upload).toHaveBeenCalledTimes(1);
  });
});

describe('POST ticket assets', () => {
  const written = () => m.query.mock.calls.filter(([text]) => /assets_assigned_tickets/.test(text)).length;

  it('saves the list for technicians on an open ticket', async () => {
    expect((await assets({ caseId: 4, assetIds: [1, 2] })).status).toBe(201);
    expect(written()).toBe(3);
  });

  it('refuses others, resolved and unknown tickets without changes', async () => {
    m.isOperator.mockResolvedValue(false);
    expect((await assets({ caseId: 4, assetIds: [1] })).status).toBe(403);
    m.isOperator.mockResolvedValue(true);
    ticketStatus = 2;
    expect((await assets({ caseId: 4, assetIds: [1] })).status).toBe(409);
    ticketStatus = undefined;
    expect((await assets({ caseId: 4, assetIds: [1] })).status).toBe(404);
    m.user.mockResolvedValue(null);
    expect((await assets({ caseId: 4, assetIds: [1] })).status).toBe(401);
    expect(written()).toBe(0);
  });
});
