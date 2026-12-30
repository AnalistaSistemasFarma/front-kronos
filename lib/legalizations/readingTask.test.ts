import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  calls: [] as string[],
  files: [] as { id: string; name: string }[],
  legalization: { requestId: 5, idCompany: 7, taskTemplateId: 90, columns: [], rows: [], creditor: 'P1' } as Record<string, unknown> | null,
  replies: [] as { id: number; body: string; file_name: null; content_type: null; onedrive_item_id: null }[],
  sapFails: false,
}));
const CATALOG = { companyName: 'DEMO', companyNit: '1', habits: [], concepts: [], taxCodes: [], costCenters: [] };

vi.mock('../../components/microsoft-365/useGetMicrosoftToken', () => ({ useGetMicrosoftToken: async () => 'token' }));
vi.mock('../chat/attachmentStorage', () => ({ downloadChatAttachment: async () => null, uploadChatAttachments: async () => [{ file_name: 'context.json', content_type: 'application/json', size_bytes: 1, onedrive_item_id: 'ctx', web_url: null }] }));
vi.mock('../onedrive/graphFolderUpload', () => ({ listOneDriveFolderFiles: async () => m.files }));
vi.mock('../sap/serviceLayer', () => ({ sapLogout: async () => undefined }));
vi.mock('../workflow-sap/executionLog', () => ({ startStep: async () => 1, finishStep: async (_id: number, r: { status: string }) => void m.calls.push(`log ${r.status}`) }));
vi.mock('../workflow/advanceSequentialTask.js', () => ({ advanceSequentialTask: async () => void m.calls.push('next task') }));
vi.mock('./draftService', () => ({
  READ_ACTION: 'legalization.read',
  companyOf: async () => ({ companyName: 'DEMO' }),
  loadLegalization: async () => m.legalization,
  saveRows: async () => void m.calls.push('save'),
  createLegalizationDraft: async () => void m.calls.push('draft'),
}));
vi.mock('./sapCatalog', () => ({
  loginLegalizationCompany: async () => { if (m.sapFails) throw new Error('SAP is down'); return {}; },
  lookUpInvoices: async () => ({ recorded: {}, suppliers: {} }),
  readCatalog: async () => CATALOG,
  readPersonHistory: async () => ({ habits: [], usualCostCenter: null }),
}));
vi.mock('../mssqlPool', () => ({
  sql: { NVarChar: () => undefined },
  withMssqlPool: async (work: (pool: unknown) => unknown) => {
    const request = { input: () => request, query: async (text: string) => {
      if (text.includes('agent_task_dispatch d')) return { recordset: [{ id_dispatch: 1, id_request_general: 5, id_task_request: 9, id_message: 20, id_conversation: 3, agent_name: 'Tina' }] };
      if (text.includes('FROM dbo.chat_message m')) return { recordset: m.replies };
      m.calls.push('close task');
      return { recordset: [{ id_request_general: 5, id_task: 90, id_process_category: 114, display_order: 0, subject_request: null }] };
    } };
    return work({ request: () => request });
  },
}));

import { collectReadings, readingMessage } from './readingTask';

const info = { idDispatch: 1, idRequest: 5, idTask: 90, idTaskRequest: 9, idConversation: 3 };
const reply = (body: string) => ({ id: 21, body, file_name: null, content_type: null, onedrive_item_id: null });

beforeEach(() => {
  m.calls = [];
  m.sapFails = false;
  m.files = [{ id: 'f1', name: 'cafe.pdf' }, { id: 'f2', name: 'lista.xlsx' }];
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('message for the agent', () => {
  it('carries the invoices of the request and the data of SAP', async () => {
    const message = await readingMessage(info);
    expect(message).toMatchObject({ attachments: [{ file_name: 'cafe.pdf', onedrive_item_id: 'f1' }, { file_name: 'context.json' }] });
    expect((message as { body: string }).body).toContain('solicitud 5 (tarea 9)');
  });
  it('is the usual one for any other task', async () => {
    expect(await readingMessage({ ...info, idTask: 91 })).toBeNull();
  });
  it('without invoices, accounting goes on and knows why', async () => {
    m.files = [];
    expect(await readingMessage(info)).toBe('closed');
    expect(m.calls).toEqual(['log error', 'close task', 'next task']);
  });
});

describe('answer of the agent', () => {
  const invoices = JSON.stringify({ invoices: [{ fileName: 'cafe.pdf', supplierNit: '1', total: 10, lines: [{ base: 10, tax: 0 }] }] });
  it('waits while the agent only says what it is going to do', async () => {
    m.replies = [reply('Voy a leer las facturas.')];
    await collectReadings();
    expect(m.calls).toEqual([]);
  });
  it('saves the table, creates the draft and then gives the turn to accounting', async () => {
    m.replies = [reply(`\`\`\`json\n${invoices}\n\`\`\``)];
    await collectReadings();
    expect(m.calls).toEqual(['save', 'log ok', 'draft', 'close task', 'next task']);
  });
  it('without invoices in the answer, accounting goes on too', async () => {
    m.replies = [reply('```json\n{"invoices":[]}\n```')];
    await collectReadings();
    expect(m.calls).toEqual(['log error', 'close task', 'next task']);
  });
  it('keeps the task open when SAP fails, and does not insist at once', async () => {
    m.sapFails = true;
    m.replies = [reply(`\`\`\`json\n${invoices}\n\`\`\``)];
    await collectReadings();
    m.sapFails = false;
    await collectReadings();
    expect(m.calls).toEqual([]);
  });
});
