import { describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AuthScope } from '../src/auth.js';
import { KNOWN_TOOLS } from '../src/server.js';
import { ATTENDANCE_TOOLS, checkRange, clockName, cronosegUrl, registerAttendanceTools } from '../src/tools/attendance.js';
import { connectClient } from './helpers.js';

/** Attendance tools (2026-12-14): per-key registration, company scope and read-only queries. */

const noopAudit = { log: async () => {} };
const base: AuthScope = { agent: 'normianalix', role: 'reader', allCompanies: false, companyIds: [1] };

function fakeClient(rows: unknown[] = []) {
  const seen: string[] = [];
  return {
    seen,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    $queryRaw: (async (q: any) => {
      seen.push(q.sql);
      return rows;
    }) as never,
  };
}

async function connect(scope: AuthScope, companyId: number | null, client = fakeClient()) {
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  registerAttendanceTools(server, { scope, audit: noopAudit, resolveCompanyId: async () => companyId, client });
  return { mcp: await connectClient(server), client };
}

describe('attendance tools', () => {
  it('are registered only when the key lists them', async () => {
    const none = await connect(base, 1);
    // With no tool registered the server has no tools capability at all.
    await expect(none.mcp.listTools()).rejects.toThrow();
    const all = await connect({ ...base, allowedTools: [...ATTENDANCE_TOOLS] }, 1);
    expect((await all.mcp.listTools()).tools.map((t) => t.name).sort()).toEqual([...ATTENDANCE_TOOLS].sort());
    for (const t of ATTENDANCE_TOOLS) expect(KNOWN_TOOLS.has(t)).toBe(true);
  });

  it('deny keys that do not reach FARMALOGICA S.A.', async () => {
    const { mcp, client } = await connect({ ...base, companyIds: [8], allowedTools: ['attendance_summary'] }, 1);
    const res = await mcp.callTool({ name: 'attendance_summary', arguments: { from: '2026-12-01', to: '2026-12-07' } });
    expect(res.isError).toBe(true);
    expect(client.seen).toHaveLength(0);
  });

  it('runs read-only queries with the clock name', async () => {
    const client = fakeClient([{ name: 'X', date: '2026-12-01', time: '06:00', clock: '4' }]);
    const { mcp } = await connect({ ...base, allowedTools: ['attendance_punches'] }, 1, client);
    const res = await mcp.callTool({ name: 'attendance_punches', arguments: { from: '2026-12-01', to: '2026-12-02', clock: '4' } });
    expect(res.isError).toBeFalsy();
    const body = JSON.parse((res.content as Array<{ text: string }>)[0].text);
    expect(body.punches[0].clockName).toBe('Acondicionamiento Ryan (Virdi)');
    expect(client.seen.every((s) => /^\s*SELECT/i.test(s))).toBe(true);
  });

  it('never selects the national id of a person', async () => {
    const client = fakeClient();
    const { mcp } = await connect({ ...base, allowedTools: [...ATTENDANCE_TOOLS] }, 1, client);
    const range = { from: '2026-12-01', to: '2026-12-02' };
    for (const name of ['attendance_punches', 'attendance_overtime']) await mcp.callTool({ name, arguments: range });
    expect(client.seen).toHaveLength(2);
    expect(client.seen.join(' ')).not.toMatch(/Identificacion/i);
  });

  it('limits the date range', () => {
    expect(() => checkRange('2026-12-01', '2026-12-31')).not.toThrow();
    expect(() => checkRange('2026-01-01', '2026-12-31')).toThrow();
    expect(() => checkRange('2026-12-05', '2026-12-01')).toThrow();
  });

  it('builds the connection url with escaped credentials and names unknown clocks', () => {
    const url = cronosegUrl({ ATT_CRONOSEG_SERVER: '192.168.10.3', ATT_CRONOSEG_USER: 'u', ATT_CRONOSEG_PASSWORD: 'p;a}b' } as NodeJS.ProcessEnv);
    expect(url).toContain('password={p;a}}b}');
    expect(cronosegUrl({} as NodeJS.ProcessEnv)).toBeNull();
    expect(clockName('99')).toBe('Reloj 99');
  });
});
