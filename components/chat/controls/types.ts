import type { Catalog, ControlRule } from '../../../lib/agent-controls/engine';
import type { GrantState } from '../../../lib/agent-controls/grant-rules';
import type { LinkState } from '../../../lib/agent-controls/link-rules';
import type { ChangeAuthor } from '../../../lib/agent-controls/authors';
import type { MemoryState } from '../../../lib/agent-controls/memory-rules';

export interface AgentControls {
  code: string;
  name: string;
  revision: number;
  enabled: boolean;
  turnsPerDay: number;
  deciderEnabled: boolean;
  updatedBy: string;
  updatedAt: string;
  catalog: Catalog | null;
  usage: { turns?: number; stopped?: boolean; account?: number | null; processes?: number; processesCap?: number } | null;
  appliedRevision: number | null;
  appliedAt: string | null;
  lastSeenAt: string | null;
}

export type StoredRule = ControlRule & { reason: string; created_by: string; created_at: string };

export interface ControlsData {
  agent: AgentControls;
  rules: StoredRule[];
  history: Array<{ id: number; revision: number; action: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; changed_by: string; changed_at: string }>;
  blocks: Array<{ day: string; person: string; tool: string; company: string; rule_name: string; attempts: number; last_at: string }>;
  people: Array<{ email: string; name: string }>;
  canManage: boolean;
  /** email -> who it is. */
  authors?: Record<string, ChangeAuthor>;
  /** Null: the shared memory is not installed here. */
  memory?: MemoryState | null;
  links?: LinkState | null;
  resources?: GrantState | null;
}

export class ControlsRequestError extends Error {
  constructor(message: string, readonly needsConfirmation: boolean) {
    super(message);
  }
}

export async function postControls<T = unknown>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/chat/controls', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ControlsRequestError(data.error || 'No se pudo completar la acción.', Boolean(data.needsConfirmation));
  return data as T;
}
