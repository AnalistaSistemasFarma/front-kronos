import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const owned = vi.hoisted(() => vi.fn());
const assigned = vi.hoisted(() => vi.fn());
vi.mock('../../avatar/responsables', () => ({ readAgentOwnerIds: owned }));
vi.mock('../../avatar/service', () => ({ readAgentsAssignedOnlyTo: assigned }));

import { readPersonalAgentIds } from '../personal-agents';

describe('readPersonalAgentIds', () => {
  beforeEach(() => {
    owned.mockReset().mockResolvedValue(new Set([1]));
    assigned.mockReset().mockResolvedValue(new Set([2]));
  });

  it('joins the owned and the only-assigned, and asks once', async () => {
    expect(await readPersonalAgentIds('a@example.com', [1, 2, 3])).toEqual(new Set([1, 2]));
    await readPersonalAgentIds('A@example.com', [3, 2, 1]);
    expect(owned).toHaveBeenCalledTimes(1);
    await readPersonalAgentIds('a@example.com', [1, 2]);
    expect(owned).toHaveBeenCalledTimes(2);
  });

  it('without any, the only one the person can use', async () => {
    owned.mockResolvedValue(new Set());
    assigned.mockResolvedValue(new Set());
    expect(await readPersonalAgentIds('c@example.com', [7])).toEqual(new Set([7]));
    expect(await readPersonalAgentIds('c@example.com', [7, 8])).toEqual(new Set());
    expect(await readPersonalAgentIds('c@example.com', [])).toEqual(new Set());
  });

  it('a failure means none and is not remembered', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    owned.mockRejectedValueOnce(new Error('down'));
    expect(await readPersonalAgentIds('b@example.com', [1, 2])).toEqual(new Set());
    expect(await readPersonalAgentIds('b@example.com', [1, 2])).toEqual(new Set([1, 2]));
  });
});
