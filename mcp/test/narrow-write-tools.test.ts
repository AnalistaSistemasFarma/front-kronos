import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbClientGetsDefaultDashboardSave, PROJECT_APPLY_PERMISSION, scopeFromDbEntry } from '../src/auth.js';
import type { DbApiKeyEntry } from '../src/dbKeys.js';
import { IA_ACCESS_TOOL } from '../src/tools/iaAccess.js';

const READ_TOOL = 'kronos_get_request';

function entry(over: Partial<DbApiKeyEntry> = {}): DbApiKeyEntry {
  return {
    keyId: 1,
    keyHash: 'h',
    clientId: 1,
    name: 'Agent',
    agentCode: 'agent',
    allCompanies: false,
    companyIds: [3],
    allowedTools: [READ_TOOL, IA_ACCESS_TOOL],
    canWrite: true,
    writeTools: [IA_ACCESS_TOOL],
    ...over,
  };
}

/** Tools that write and that a scope gets only by the default of a general writer. */
const writerDefaults = () => {
  const writer = scopeFromDbEntry(entry({ writeTools: [IA_ACCESS_TOOL, 'kronos_add_note'] })).allowedTools ?? [];
  const reader = scopeFromDbEntry(entry({ canWrite: false, writeTools: [] })).allowedTools ?? [];
  return writer.filter((tool) => !reader.includes(tool));
};

describe('kronos_request_ia_access is a narrow write tool', () => {
  // The test setup turns the default grants off; production has them on.
  beforeEach(() => {
    vi.stubEnv('MCP_DASHBOARD_TOOLS_DEFAULT', 'on');
    vi.stubEnv('MCP_PROJECT_ADMIN_TOOLS_DEFAULT', 'on');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('alone, or with the ticket tools, does not make the client a general writer', () => {
    for (const writeTools of [
      [IA_ACCESS_TOOL],
      [IA_ACCESS_TOOL, 'kronos_create_ticket'],
      [IA_ACCESS_TOOL, 'kronos_create_ticket', 'kronos_resolve_ticket'],
    ]) {
      expect(dbClientGetsDefaultDashboardSave({ canWrite: true, writeTools })).toBe(false);
    }
  });

  it('the key gets the tool and its reads, and none of the writer defaults', () => {
    const tools = scopeFromDbEntry(entry()).allowedTools ?? [];
    expect(tools).toEqual(expect.arrayContaining([READ_TOOL, IA_ACCESS_TOOL]));
    expect(writerDefaults()).toEqual(expect.arrayContaining(['dashboard_save', PROJECT_APPLY_PERMISSION]));
    for (const tool of writerDefaults()) expect(tools).not.toContain(tool);
  });

  it('a client with another write permission keeps the default dashboard_save', () => {
    const tools = scopeFromDbEntry(entry({ writeTools: [IA_ACCESS_TOOL, 'kronos_add_note'] })).allowedTools ?? [];
    expect(tools).toContain('dashboard_save');
  });

  it('a dashboard_save that was granted on purpose stays', () => {
    const tools = scopeFromDbEntry(
      entry({ allowedTools: [IA_ACCESS_TOOL, 'dashboard_save'], writeTools: [IA_ACCESS_TOOL, 'dashboard_save'] })
    ).allowedTools ?? [];
    expect(tools).toContain('dashboard_save');
  });

  it('a client without agentCode does not get the tool', () => {
    expect(scopeFromDbEntry(entry({ agentCode: null })).allowedTools ?? []).not.toContain(IA_ACCESS_TOOL);
  });
});
