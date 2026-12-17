import { beforeEach, describe, expect, it, vi } from 'vitest';

// GET /api/sgc/audit-trail with the session and the database mocked: the old and
// new value columns of the screen (JSON) and of the CSV/Excel export (OQ-12).
// The SQL Server integration lives in tests/integration/sgc/company-audit.

const { getSgcRequestContext, canSeeCompanyAudit, queryCompanyAudit, exportCompanyAudit } = vi.hoisted(() => ({
  getSgcRequestContext: vi.fn(),
  canSeeCompanyAudit: vi.fn(),
  queryCompanyAudit: vi.fn(),
  exportCompanyAudit: vi.fn(),
}));

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('../../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../../lib/prisma', () => ({ prisma: { marker: 'app-prisma' } }));
vi.mock('../_lib/context', async (importOriginal) => ({ ...(await importOriginal<typeof import('../_lib/context')>()), getSgcRequestContext }));
vi.mock('../audit-trail/access', () => ({ canSeeCompanyAudit, AUDIT_TRAIL_FORBIDDEN: 'forbidden' }));
vi.mock('../../../../lib/sgc/db/companyAudit', () => ({ queryCompanyAudit, exportCompanyAudit }));

import ExcelJS from 'exceljs';
import { GET } from '../audit-trail/route';

const ctx = { email: 'quality@onelatampharma.com', access: [], actor: { email: 'quality@onelatampharma.com', ip: '10.0.0.1', userAgent: 'vitest' } };
const row = {
  id: '9',
  at: '2026-12-17T15:00:00.000Z',
  actor: 'author@onelatampharma.com',
  action: 'documento.estado',
  entity: 'document',
  entityId: '51',
  ip: '10.0.0.2',
  detail: 'OLP-GCC-04-FR-010 changed state',
  before: ['status: BORRADOR'],
  after: ['status: VIGENTE'],
  beforeJson: '{"status":"BORRADOR"}',
  afterJson: '{"status":"VIGENTE"}',
};
const req = (qs: string) => new Request(`https://synerlink.test/api/sgc/audit-trail?company=3${qs}`);

describe('GET /api/sgc/audit-trail · old and new values', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSgcRequestContext.mockResolvedValue(ctx);
    canSeeCompanyAudit.mockResolvedValue(true);
    queryCompanyAudit.mockResolvedValue({ total: 1, page: 1, pageSize: 50, events: [row] });
    exportCompanyAudit.mockResolvedValue({ rows: [row], truncated: false });
  });

  it('the screen JSON carries the compact and full old and new values', async () => {
    const res = await GET(req(''));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.events[0]).toMatchObject({ before: ['status: BORRADOR'], after: ['status: VIGENTE'], beforeJson: '{"status":"BORRADOR"}', afterJson: '{"status":"VIGENTE"}' });
  });

  it('without Quality access nothing is queried (403)', async () => {
    canSeeCompanyAudit.mockResolvedValue(false);
    const res = await GET(req('&format=xlsx'));
    expect(res.status).toBe(403);
    expect(exportCompanyAudit).not.toHaveBeenCalled();
  });

  it('the Excel export has the four value columns with the values of each event', async () => {
    const res = await GET(req('&format=xlsx'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('spreadsheetml');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await res.arrayBuffer()) as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Auditoría')!;
    const header = (ws.getRow(1).values as unknown[]).slice(1);
    expect(header.slice(7)).toEqual(['valor_anterior', 'valor_nuevo', 'valor_anterior_json', 'valor_nuevo_json']);
    expect((ws.getRow(2).values as unknown[]).slice(8)).toEqual(['status: BORRADOR', 'status: VIGENTE', '{"status":"BORRADOR"}', '{"status":"VIGENTE"}']);
    expect(ws.getColumn(8).width).toBe(60);
    expect(exportCompanyAudit).toHaveBeenCalledWith({ marker: 'app-prisma' }, 3, expect.any(Object), 'xlsx', ctx.actor);
  });

  it('the CSV export has the same value columns', async () => {
    const res = await GET(req('&format=csv'));
    const csv = await res.text();
    expect(csv.split('\r\n')[0]).toContain('"valor_anterior";"valor_nuevo";"valor_anterior_json";"valor_nuevo_json"');
    expect(csv).toContain('"status: BORRADOR";"status: VIGENTE"');
  });
});
