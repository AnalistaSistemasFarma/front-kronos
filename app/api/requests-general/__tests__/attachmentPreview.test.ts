import { beforeEach, describe, expect, it, vi } from 'vitest';

// attachment-file with preview=1 (phone viewer): same refusals as the download, stamps kept, nothing stale.
const m = vi.hoisted(() => ({
  session: vi.fn(),
  vigilance: vi.fn(),
  viewOnly: vi.fn(),
  participant: vi.fn(),
  meta: vi.fn(),
  download: vi.fn(),
  bag: vi.fn(),
  draft: vi.fn(),
  draftInfo: vi.fn(),
  marks: vi.fn(),
  pdf: vi.fn(),
  sheets: vi.fn(),
  raw: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: m.session }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/mssqlPool', () => ({ sql: {}, withMssqlPool: (fn: (p: unknown) => unknown) => fn({}) }));
vi.mock('../../../../lib/pharmacovigilance/access', () => ({ canOpenRequestOutsideModule: m.vigilance }));
vi.mock('../../../../lib/workflow/requestProtection', async (original) => ({
  ...(await original<typeof import('../../../../lib/workflow/requestProtection')>()),
  requestViewOnly: m.viewOnly,
}));
vi.mock('../../../../lib/workflow-doc/access', () => ({ canReadRequestDocuments: m.participant }));
vi.mock('../../../../lib/onedrive/root', () => ({ oneDriveRoot: () => 'ROOT' }));
vi.mock('../../../../components/microsoft-365/useGetMicrosoftToken', () => ({ useGetMicrosoftToken: async () => 'token' }));
vi.mock('../../../../lib/onedrive/graphFolderUpload', () => ({
  getOneDriveItemMeta: m.meta,
  isOneDriveItemInFolder: (meta: { folder: string }, segments: string[]) => meta.folder === segments.join('/'),
  listOneDriveFolderFiles: async () => [],
  downloadOneDriveItemContent: m.download,
}));
vi.mock('../../../../lib/orion/service', () => ({ loadOrionFormBag: m.bag }));
vi.mock('../../../../lib/orion/formValue', () => ({ getOrionDocumentFromBag: () => ({ status: 'EN_PROCESO' }) }));
vi.mock('../../../../lib/orion/validatorMarks', () => ({ applyValidatorMarks: m.marks }));
vi.mock('../../../../lib/orion/annotationService', () => ({ applyDocumentAnnotations: async (pdf: Uint8Array) => pdf }));
vi.mock('../../../../lib/orion/draftService', () => ({ getOrionDraftInfo: m.draftInfo }));
vi.mock('../../../../lib/orion/draftState', () => ({ findDraftForOneDriveItem: m.draft }));
vi.mock('../../../../lib/orion/draftRouteAuth', () => ({ getDraftSessionActor: async () => ({ userId: 'u1' }) }));
vi.mock('../../../../lib/chat/visor-servidor', () => ({ pdfDeAdjunto: m.pdf, hojasDeAdjunto: m.sheets })); // english-check-ignore: existing chat viewer functions
vi.mock('../../../../lib/chat/attachmentStorage', () => ({ downloadChatAttachment: m.raw }));

import { GET } from '../attachment-file/route';

const get = (query = '&preview=1') => GET(new Request(`http://x/api/requests-general/attachment-file?requestId=5&fileId=F1${query}`));
const file = (name: string, extra: Record<string, unknown> = {}) => ({ id: 'F1', name, mimeType: null, cTag: 'v1', parentName: 'x', folder: 'ROOT/TEC/SG/Request-5', ...extra });
const text = (value: string) => ({ stream: new Response(value).body, contentLength: null, status: 200, contentRange: null });
const nothingRead = () => {
  for (const read of [m.pdf, m.sheets, m.raw, m.download]) expect(read).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  m.session.mockResolvedValue({ user: { email: 'ana@example.com' } });
  m.vigilance.mockResolvedValue(true);
  m.viewOnly.mockResolvedValue(false);
  m.participant.mockResolvedValue(true);
  m.meta.mockResolvedValue(file('contrato.docx'));
  m.bag.mockResolvedValue({ bag: {} });
  m.draft.mockReturnValue(null);
  m.marks.mockResolvedValue(new TextEncoder().encode('%PDF-stamped'));
  m.download.mockResolvedValue({ buffer: new TextEncoder().encode('%PDF-raw'), contentType: 'application/pdf', fileName: 'a.pdf' });
  m.pdf.mockResolvedValue(new TextEncoder().encode('%PDF-converted'));
  m.sheets.mockResolvedValue({ hojas: [], css: '', formulasSinCalcular: 0 }); // english-check-ignore: chat viewer contract
  m.raw.mockImplementation(async () => text('<script>1</script>'));
});

describe('refusals, the same as the download', () => {
  it.each([
    ['no session', () => m.session.mockResolvedValue(null), 401],
    ['vigilance request of others', () => m.vigilance.mockResolvedValue(false), 403],
    ['file of another request', () => m.meta.mockResolvedValue(file('contrato.docx', { folder: 'ROOT/TEC/SG/Request-6' })), 404],
    ['unknown file', () => m.meta.mockResolvedValue(null), 404],
    ['restricted flow, not a participant', () => (m.viewOnly.mockResolvedValue(true), m.participant.mockResolvedValue(false)), 403],
    ['restricted flow, Word file', () => m.viewOnly.mockResolvedValue(true), 415],
    ['Word in preparation by someone else', () => (m.draft.mockReturnValue({ fileId: 'F1', draft: { status: 'BORRADOR' } }), m.draftInfo.mockResolvedValue({ isElaborator: false })), 403], // english-check-ignore: stored status
    ['Word whose draft cannot be checked', () => m.bag.mockRejectedValue(new Error('db')), 403],
  ])('%s', async (_name, arrange, status) => {
    arrange();
    expect((await get()).status).toBe(status);
    expect((await get('&download=1')).status).toBe(status === 415 ? 403 : status);
    nothingRead();
  });
});

describe('what each file shows', () => {
  it('Word becomes a PDF, tied to its version and never stored by the browser', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(m.pdf).toHaveBeenCalledWith('F1', 'v1');
  });

  it('Excel: sheets, or PDF when asked', async () => {
    m.meta.mockResolvedValue(file('precios.xlsx'));
    expect((await get()).status).toBe(200);
    expect(m.sheets).toHaveBeenCalledWith('F1', 'v1');
    await get('&preview=1&como=pdf'); // english-check-ignore: chat viewer contract
    expect(m.pdf).toHaveBeenCalledWith('F1', 'v1');
  });

  it('a PDF keeps its stamps', async () => {
    m.meta.mockResolvedValue(file('acta.pdf', { cTag: null }));
    expect(await (await get()).text()).toBe('%PDF-stamped');
    expect(m.raw).not.toHaveBeenCalled();
  });

  it('a web page is shown as text, not run', async () => {
    m.meta.mockResolvedValue(file('page.html'));
    const res = await get();
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('without preview nothing changes', async () => {
    m.download.mockResolvedValue({ buffer: new TextEncoder().encode('word'), contentType: 'application/msword', fileName: 'contrato.docx' });
    const res = await get('');
    expect(await res.text()).toBe('word');
    expect(m.pdf).not.toHaveBeenCalled();
  });
});
