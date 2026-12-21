/**
 * Agent steps in the execution history (src/agentLog.ts):
 * - automatic record of write tools run with an agent key;
 * - kronos_log_agent_decision (explicit record of reads, extracted data and decisions).
 *
 * Prisma is mocked (helpers.ts); no real DB needed.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTools } from '../src/tools/index.js';
import { setPrisma } from '../src/db.js';
import type { AuthScope } from '../src/auth.js';
import { locateToolStep, sanitizeForLog } from '../src/agentLog.js';
import { createMockPrisma, connectClient, callJson, type MockPrisma, type CapturedRawQuery } from './helpers.js';

const noopAudit = { log: async () => {} };
const agentScope: AuthScope = { agent: 'laura', role: 'admin', allCompanies: true, companyIds: [], agentCode: 'laura' };
const plainScope: AuthScope = { agent: 'horus', role: 'admin', allCompanies: true, companyIds: [] };

let mock: MockPrisma;

beforeEach(() => {
  mock = createMockPrisma();
  // @ts-expect-error partial mock compatible for tests
  setPrisma(mock);
});

async function client(scope: AuthScope) {
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  registerTools(server, { scope, audit: noopAudit, maxPageSize: 200, defaultPageSize: 50 });
  return connectClient(server);
}

const agentInserts = () => mock.capturedRaw.filter((q) => /INSERT INTO dbo\.workflow_execution_log/i.test(q.text));

function resolveTaskRules() {
  return (q: CapturedRawQuery): unknown[] | undefined => {
    const t = q.text.replace(/\s+/g, ' ');
    if (/INSERT INTO dbo\.workflow_execution_log/i.test(t)) return [{ id: 77 }];
    if (/SELECT TOP 1 trg\.id, trg\.id_request_general/i.test(t)) {
      return [{ id: 900, id_request_general: 50, id_task: 10, id_status: 4, id_assigned: 'lexa', id_company: 8, id_process_category: 66, is_sequential: false, display_order: 10 }];
    }
    return undefined;
  };
}

describe('sanitizeForLog', () => {
  it('omits file contents and secrets, keeps the rest', () => {
    const out = sanitizeForLog({ requestId: 5, fileName: 'a.docx', contentBase64: 'AAAA', nested: { apiKey: 'x', ok: 'y' } }) as Record<string, unknown>;
    expect(out.requestId).toBe(5);
    expect(out.fileName).toBe('a.docx');
    expect(out.contentBase64).toBe('[omitted, 4 chars]');
    expect((out.nested as Record<string, unknown>).apiKey).toBe('[omitted, 1 chars]');
    expect((out.nested as Record<string, unknown>).ok).toBe('y');
  });

  it('keeps dates as ISO text instead of an empty object', () => {
    const out = sanitizeForLog({ creation_date: new Date('2026-12-21T12:53:44.590Z') }) as Record<string, unknown>;
    expect(out.creation_date).toBe('2026-12-21T12:53:44.590Z');
  });

  it('trims very long strings', () => {
    expect(String(sanitizeForLog('x'.repeat(10_000))).length).toBe(4000);
  });
});

describe('locateToolStep', () => {
  it('finds the request and task of kronos_resolve_task', () => {
    expect(locateToolStep('kronos_resolve_task', { taskId: 900, executorUserId: 'lexa' }, { id_request: 50, id_company: 8 })).toEqual({
      idRequest: 50,
      idTaskRequest: 900,
      idUser: 'lexa',
      idCompany: 8,
    });
  });

  it('uses requestId from the params when the result has no request', () => {
    expect(locateToolStep('kronos_set_request_fields', { requestId: 12 }, { inserted: 1 }).idRequest).toBe(12);
  });
});

describe('automatic agent step', () => {
  it('records an agent step when an agent key resolves a task', async () => {
    mock.rawResolvers = [resolveTaskRules()];
    const c = await client(agentScope);
    const { isError } = await callJson(c, 'kronos_resolve_task', { taskId: 900, resolution: 'Revisado sin observaciones' });
    expect(isError ?? false).toBe(false);
    const ins = agentInserts();
    expect(ins).toHaveLength(1);
    expect(ins[0].text).toMatch(/N'agent'/);
    expect(ins[0].values).toContain('laura');
    expect(ins[0].values).toContain('kronos_resolve_task');
    expect(ins[0].values).toContain(50);
  });

  it('does not record anything for a key without agent code', async () => {
    mock.rawResolvers = [resolveTaskRules()];
    const c = await client(plainScope);
    await callJson(c, 'kronos_resolve_task', { taskId: 900, resolution: 'Revisado' });
    expect(agentInserts()).toHaveLength(0);
  });

  it('records the error when the write tool fails', async () => {
    mock.rawResolvers = [
      (q) => (/INSERT INTO dbo\.workflow_execution_log/i.test(q.text) ? [{ id: 78 }] : undefined),
    ];
    const c = await client(agentScope);
    const { isError } = await callJson(c, 'kronos_set_request_fields', { requestId: 12, values: [{ id_field: 1, id_option: 2 }] });
    expect(isError).toBe(true);
    const ins = agentInserts();
    expect(ins).toHaveLength(1);
    expect(ins[0].values).toContain('error');
    expect(ins[0].values).toContain(12);
  });
});

describe('kronos_log_agent_decision', () => {
  it('stores reads, extracted data and the decision as one agent step', async () => {
    mock.rawResolvers = [
      (q) => {
        const t = q.text.replace(/\s+/g, ' ');
        if (/INSERT INTO dbo\.workflow_execution_log/i.test(t)) return [{ id: 91 }];
        if (/SELECT TOP 1 rg\.id_company FROM requests_general rg/i.test(t)) return [{ id_company: 8 }];
        if (/SELECT TOP 1 1 AS ok FROM task_request_general trg/i.test(t)) return [{ ok: 1 }];
        return undefined;
      },
    ];
    const c = await client(agentScope);
    const { data, isError } = await callJson(c, 'kronos_log_agent_decision', {
      requestId: 50,
      taskId: 900,
      stepName: 'Revisión preliminar de documentos',
      read: [{ item: 'Cámara de Comercio.pdf', detail: 'expedida hace 12 días' }],
      extracted: [{ field: 'Contratista - NIT', value: '901.234.567-8', source: 'Cámara de Comercio, página 1' }],
      decision: 'Sin observaciones. Tipología propuesta: Transporte.',
      reasons: ['Cámara de Comercio vigente', 'Habilitación del Ministerio de Transporte encontrada'],
      confidence: 'alta',
    });
    expect(isError ?? false).toBe(false);
    expect((data as { id_step: number }).id_step).toBe(91);
    const ins = agentInserts();
    expect(ins).toHaveLength(1);
    const detail = ins[0].values.find((v) => typeof v === 'string' && v.includes('"extracted"')) as string;
    expect(JSON.parse(detail).extracted[0].field).toBe('Contratista - NIT');
    expect(ins[0].values).toContain('decision');
  });

  it('rejects a request outside the key scope', async () => {
    mock.rawResolvers = [(q) => (/FROM requests_general rg/i.test(q.text) ? [] : undefined)];
    const c = await client(agentScope);
    const { isError, data } = await callJson(c, 'kronos_log_agent_decision', { requestId: 50, stepName: 'x', decision: 'y' });
    expect(isError).toBe(true);
    expect(String(data)).toMatch(/fuera de alcance/);
    expect(agentInserts()).toHaveLength(0);
  });
});

describe('scope of the automatic record', () => {
  it('limits the insert to requests of the key companies', async () => {
    mock.rawResolvers = [(q) => (/INSERT INTO dbo\.workflow_execution_log/i.test(q.text) ? [] : undefined)];
    const c = await client({ ...agentScope, allCompanies: false, companyIds: [8] });
    await callJson(c, 'kronos_set_request_fields', { requestId: 12, values: [{ id_field: 1, id_option: 2 }] });
    const ins = agentInserts();
    expect(ins).toHaveLength(1);
    expect(ins[0].text).toMatch(/WHERE EXISTS\s*\(\s*SELECT 1 FROM requests_general rq/);
    expect(ins[0].values).toContain(8);
  });
});
