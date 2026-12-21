/**
 * The inventory sync auto-resolves findings that are no longer seen, but must
 * never touch prompt_injection findings (reported by agents, resolved by people).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prisma } = vi.hoisted(() => ({
  prisma: {
    agentAuditFinding: { upsert: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  },
}));

vi.mock('@/lib/prisma', () => ({ prisma }));
vi.mock('../../prisma', () => ({ prisma }));

import { RULES_NOT_AUTO_RESOLVED, sincronizarHallazgos } from '../inventory-db';
import type { InventoryAgent } from '../inventory';

// A clean agent: the inventory rules produce no findings for it.
const cleanAgent = { error: null, execRequiresApproval: true, mcps: [], channels: [] } as unknown as InventoryAgent;

const rows = [
  { id: 1, rule_code: 'mcp-escritura-sin-auth', subject: 'x' },
  { id: 2, rule_code: 'prompt_injection', subject: 'url:https://evil.example' },
];

describe('sincronizarHallazgos auto-resolve', () => {
  beforeEach(() => {
    prisma.agentAuditFinding.findMany.mockReset();
    prisma.agentAuditFinding.updateMany.mockReset();
    // Honor the where clause like the database would.
    prisma.agentAuditFinding.findMany.mockImplementation(async (args: { where: { rule_code?: { notIn: string[] } } }) =>
      rows.filter((r) => !args.where.rule_code?.notIn.includes(r.rule_code))
    );
    prisma.agentAuditFinding.updateMany.mockResolvedValue({ count: 1 });
  });

  it('excludes prompt_injection from the open findings it reconciles', async () => {
    const now = new Date('2026-12-19T12:00:00Z');
    await sincronizarHallazgos(7, cleanAgent, now);

    expect(RULES_NOT_AUTO_RESOLVED).toContain('prompt_injection');
    const where = prisma.agentAuditFinding.findMany.mock.calls[0][0].where;
    expect(where).toEqual({ id_agent: 7, status: 'abierto', rule_code: { notIn: ['prompt_injection'] } });
    expect(prisma.agentAuditFinding.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [1] } },
      data: { status: 'resuelto', resolved_at: now },
    });
  });

  it('does not resolve anything when the agent could not be read', async () => {
    await sincronizarHallazgos(7, { ...cleanAgent, error: 'timeout' }, new Date());
    expect(prisma.agentAuditFinding.findMany).not.toHaveBeenCalled();
    expect(prisma.agentAuditFinding.updateMany).not.toHaveBeenCalled();
  });
});
