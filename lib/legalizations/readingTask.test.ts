import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  calls: [] as string[],
  files: [] as { id: string; name: string }[],
  legalization: { requestId: 5, idCompany: 7, taskTemplateId: 90, columns: [], rows: [], creditor: 'P1' } as Record<string, unknown> | null,
  open: [] as Record<string, unknown>[],
  rows: [] as Record<string, unknown>[],
  downloads: {} as Record<string, string>,
  downloaded: [] as string[],
  saved: true,
  draft: null as object | null,
  readingTask: true,
  sapFails: false,
  searches: [] as string[],
}));
const CATALOG = { companyName: 'DEMO', companyNit: '1', habits: [], concepts: [], taxCodes: [], costCenters: [] };

vi.mock('../../components/microsoft-365/useGetMicrosoftToken', () => ({ useGetMicrosoftToken: async () => 'token' }));
vi.mock('../chat/attachmentStorage', () => ({ downloadChatAttachment: async (id: string) => (m.downloaded.push(id), { stream: new Response(m.downloads[id]).body }), uploadChatAttachments: async () => [{ file_name: 'context.json', content_type: 'application/json', size_bytes: 1, onedrive_item_id: 'ctx', web_url: null }] }));
vi.mock('../onedrive/graphFolderUpload', () => ({ listOneDriveFolderFiles: async () => m.files }));
vi.mock('../sap/serviceLayer', () => ({ sapLogout: async () => undefined }));
vi.mock('../workflow-sap/executionLog', () => ({ startStep: async () => 1, finishStep: async (_id: number, r: { status: string }) => void m.calls.push(`log ${r.status}`) }));
vi.mock('../workflow/advanceSequentialTask.js', () => ({ advanceSequentialTask: async () => void m.calls.push('next task') }));
vi.mock('./draftService', () => ({
  READ_ACTION: 'legalization.read',
  companyOf: async () => ({ companyName: 'DEMO' }),
  loadLegalization: async (requestId: number) => m.legalization && { ...m.legalization, requestId },
  savedCode: async () => null,
  saveRows: async ({ requestId }: { requestId: number }) => (m.saved && m.calls.push(`save ${requestId}`), m.saved),
  createLegalizationDraft: async () => void m.calls.push('draft'),
}));
vi.mock('./sapDraft', () => ({ findDraft: async () => m.draft }));
vi.mock('./sapCatalog', () => ({
  loginLegalizationCompany: async () => { if (m.sapFails) throw new Error('SAP is down'); return {}; },
  lookUpInvoices: async () => ({ recorded: {}, suppliers: {} }),
  readCatalog: async () => CATALOG,
  readPersonHistory: async () => ({ habits: [], usualCostCenter: null }),
}));
vi.mock('../mssqlPool', () => ({
  sql: { NVarChar: () => undefined, DateTime2: () => undefined },
  withMssqlPool: async (work: (pool: unknown) => unknown) => {
    const request = { input: () => request, query: async (text: string) => {
      if (text.includes('created_at >=')) m.searches.push(text);
      if (text.includes('agent_task_dispatch d')) return { recordset: m.open };
      if (text.includes('FROM dbo.chat_message m')) return { recordset: m.rows };
      if (text.includes('f.field_label, f.config_json')) return { recordset: [{ field_label: 'Tabla Legalizaciones', config_json: JSON.stringify({ columns: ['NIT', 'Concepto', 'Valor'].map((label, i) => ({ key: `c${i}`, label, type: 'text' })), filledAtTask: m.readingTask ? 90 : 91 }) }] };
      m.calls.push('close task');
      return { recordset: [{ id_request_general: 5, id_task: 90, id_process_category: 114, display_order: 0, subject_request: null }] };
    } };
    return work({ request: () => request });
  },
}));

import { collectReadings, isReadingTask, readingMessage } from './readingTask';

const info = { idDispatch: 1, idRequest: 5, idTask: 90, idTaskRequest: 9, idConversation: 3 };
let nextId = 0;
let dispatch = 0;
const row = (role: string, body: string, file: object = {}) => ({ id: ++nextId, role, body, file_name: null, content_type: null, onedrive_item_id: null, ...file });
const reply = (body: string) => row('agent', body);
const jsonFile = (id: string) => row('agent', 'Adjunto la lectura.', { file_name: 'lectura.json', content_type: 'application/json', onedrive_item_id: id });
const sent = (id: number, file: string, note = '') => row('user', `**Despacho automático ${id}${note}.** Lectura de facturas.`, { file_name: file });
const answer = (dispatchId: unknown, fileName = 'cafe.pdf') =>
  JSON.stringify({ dispatchId, invoices: [{ fileName, supplierNit: '1', total: 10, lines: [{ base: 10, tax: 0 }] }] });
const opened = (id: number, idRequest: number) =>
  ({ id_dispatch: id, id_request_general: idRequest, id_task: 90, id_task_request: idRequest + 4, created_at: new Date(0), id_conversation: 3, agent_name: 'Tina' });
const SAVED = ['save 5', 'log ok', 'draft', 'close task', 'next task'];

beforeEach(() => {
  // Each test uses its own dispatch: the failures of the previous one do not count.
  dispatch += 10;
  Object.assign(m, { calls: [], open: [opened(dispatch, 5)], rows: [], downloads: {}, downloaded: [], saved: true, draft: null, readingTask: true });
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

it('recognizes its task by the configuration of the process', async () => {
  expect(await isReadingTask(90)).toBe(true);
  expect(await isReadingTask(92)).toBe(false);
});

describe('answer of the agent', () => {
  const collect = async (...rows: Record<string, unknown>[]) => {
    m.rows = rows;
    await collectReadings();
    return m.calls;
  };

  it('waits while the agent only says what it is going to do', async () => {
    expect(await collect(sent(dispatch, 'cafe.pdf'), reply('Voy a leer las facturas.'))).toEqual([]);
  });
  it('saves the table, creates the draft and then gives the turn to accounting', async () => {
    expect(await collect(sent(dispatch, 'cafe.pdf'), reply(`\`\`\`json\n${answer(dispatch)}\n\`\`\``))).toEqual(SAVED);
  });
  it('accepts it as a file, and in several messages', async () => {
    m.downloads.j1 = answer(String(dispatch), ' CAFE.pdf');
    expect(await collect(sent(dispatch, 'cafe.pdf'), jsonFile('j1'))).toEqual(SAVED);
    m.calls = [];
    const whole = answer(dispatch);
    expect(await collect(sent(dispatch, 'cafe.pdf'), reply(whole.slice(0, 40)), reply(whole.slice(40)))).toEqual(SAVED);
  });
  it('without invoices in the answer, accounting goes on too', async () => {
    expect(await collect(sent(dispatch, 'cafe.pdf'), reply(`{"dispatchId":${dispatch},"invoices":[]}`))).toEqual(['log error', 'close task', 'next task']);
  });
  it.each([
    ['the number is missing', () => answer(undefined)],
    ['the number is of another dispatch', () => answer(dispatch + 1)],
    ['a file is of another request', () => answer(dispatch, 'taxi.pdf')],
    ['a file has no name', () => answer(dispatch, '')],
    ['a file is the context', () => answer(dispatch, 'contexto-legalizacion.json')],
  ])('keeps the task open when %s', async (_name, json) => {
    const context = row('user', `**Despacho automático ${dispatch}.** Lectura`, { file_name: 'contexto-legalizacion.json' });
    expect(await collect(sent(dispatch, 'cafe.pdf'), context, reply(json()))).toEqual([]);
  });
  it('an answer of another reading does not hide the right one', async () => {
    expect(await collect(sent(dispatch, 'cafe.pdf'), reply(answer(dispatch + 1)), reply(answer(dispatch)))).toEqual(SAVED);
  });
  it('is searched with a margin: the clocks of the app and of the database may differ', async () => {
    m.searches = [];
    await collect(sent(dispatch, 'cafe.pdf'), reply(answer(dispatch)));
    expect(m.searches).toHaveLength(2);
    expect(m.searches[0]).toContain('r.created_at >= DATEADD(MINUTE, -10, d.created_at)');
    expect(m.searches[1]).toContain('m.created_at >= DATEADD(MINUTE, -10, @since)');
  });
  it('the margin does not take the answer of the previous reading', async () => {
    expect(await collect(sent(dispatch - 1, 'cafe.pdf'), reply(answer(dispatch)), sent(dispatch, 'cafe.pdf'))).toEqual([]);
  });
  it('an answer before the reminder still counts', async () => {
    expect(await collect(sent(dispatch, 'cafe.pdf'), reply(answer(dispatch)), sent(dispatch, 'cafe.pdf', ' (recordatorio)'))).toEqual(SAVED);
  });
  it('downloads a file of another reading only once', async () => {
    m.downloads.j2 = answer(dispatch + 1);
    const rows = [sent(dispatch, 'cafe.pdf'), jsonFile('j2')];
    await collect(...rows);
    expect(await collect(...rows)).toEqual([]);
    expect(m.downloaded).toEqual(['j2']);
  });

  describe('with two readings of two companies at once', () => {
    const second = () => dispatch + 1;
    beforeEach(() => { m.open = [opened(dispatch, 5), opened(second(), 6)]; });

    it('each request gets its own answer', async () => {
      const calls = await collect(sent(dispatch, 'cafe.pdf'), reply(answer(dispatch)), sent(second(), 'taxi.pdf'), reply(answer(second(), 'taxi.pdf')));
      expect(calls.filter((c) => c.startsWith('save')).sort()).toEqual(['save 5', 'save 6']);
    });
    it('in crossed order, none is saved in the other request and the late one stays open', async () => {
      const calls = await collect(sent(dispatch, 'cafe.pdf'), sent(second(), 'taxi.pdf'), reply(answer(second(), 'taxi.pdf')), reply(answer(dispatch)));
      expect(calls).toEqual(['save 6', 'log ok', 'draft', 'close task', 'next task']);
    });
    it('with the numbers exchanged, none is saved', async () => {
      expect(await collect(sent(dispatch, 'cafe.pdf'), sent(second(), 'taxi.pdf'), reply(answer(second(), 'cafe.pdf')), reply(answer(dispatch, 'taxi.pdf')))).toEqual([]);
    });
  });

  it('does not change a request that already has a draft, or whose task somebody closed', async () => {
    m.saved = false;
    expect(await collect(sent(dispatch, 'cafe.pdf'), reply(answer(dispatch)))).toEqual(['close task', 'next task']);
    Object.assign(m, { calls: [], saved: true, draft: { code: '1' } });
    expect(await collect(sent(dispatch, 'cafe.pdf'), reply(answer(dispatch)))).toEqual(['close task', 'next task']);
  });
  it('keeps the task open when SAP fails, and does not insist at once', async () => {
    m.sapFails = true;
    const rows = [sent(dispatch, 'cafe.pdf'), reply(answer(dispatch))];
    await collect(...rows);
    m.sapFails = false;
    expect(await collect(...rows)).toEqual([]);
  });
  it.each([[true, ['log error', 'close task', 'next task']], [false, []]])('after too many failures, closes the task only if it is a reading: %s', async (readingTask, expected) => {
    Object.assign(m, { sapFails: true, readingTask });
    vi.useFakeTimers();
    try {
      for (let i = 0; i < 5; i++) {
        await collect(sent(dispatch, 'cafe.pdf'), reply(answer(dispatch)));
        vi.advanceTimersByTime(61_000);
      }
    } finally {
      vi.useRealTimers();
    }
    expect(m.calls).toEqual(expected);
  });
});
