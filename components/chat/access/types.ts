import type { AccessAgent, AccessProposal, StoredAccessRule } from '../../../lib/agent-access/store';
import type { ChangeAuthor } from '../../../lib/agent-controls/authors';

export interface AccessData {
  /** Companies of this installation. */
  companies: string[];
  agents: AccessAgent[];
  rules: StoredAccessRule[];
  proposals: AccessProposal[];
  history: Array<{ id: number; action: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; changed_by: string; changed_at: string }>;
  authors: Record<string, ChangeAuthor>;
}

export async function postAccess(body: Record<string, unknown>): Promise<void> {
  const res = await fetch('/api/chat/controls/all', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'No se pudo completar la acción.');
}

/** Does the agent really obey this screen now? */
export function enforcement(agent: AccessAgent): { applied: boolean; text: string } {
  const online = agent.lastSeenAt !== null && Date.now() - new Date(agent.lastSeenAt).getTime() < 3 * 60_000;
  if (!online) return { applied: false, text: 'Solo informativo' };
  return agent.mode === 'enforce' ? { applied: true, text: 'Se aplica' } : { applied: false, text: 'En observación: registra, no bloquea' };
}
