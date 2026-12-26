import { activeFilterCount, statusGroupOf, type ListFilters, type StatusGroup } from './listFilters';
import type { RequestFlow } from './flowProgress';

/**
 * «Solicitudes» on phones (2026-12-26): what waits for the requester first, then what is in progress and
 * the closed requests at the end. The groups come from the real states (status_case), see statusGroupOf.
 */
export type PhoneGroupKey = 'attention' | 'progress' | 'closed';

/** Rows shown before «Ver las N». What waits for the person is always complete. */
export const GROUP_PREVIEW: Record<PhoneGroupKey, number> = { attention: Number.POSITIVE_INFINITY, progress: 10, closed: 5 };

export type PhoneRequest = {
  id: number;
  consecutive?: string | null;
  subject: string;
  company: string;
  user?: string | null;
  status: string;
  id_status_case: number;
  created_at: string;
  date_resolution?: string | null;
};

export function phoneGroupOf(request: Pick<PhoneRequest, 'id_status_case' | 'status'>): PhoneGroupKey {
  const group = statusGroupOf(request.id_status_case, request.status);
  if (group === 'returned') return 'attention';
  return group === 'pending' ? 'progress' : 'closed';
}

/** Keeps the order of the list (newest first) inside every group. */
export function groupRequests<T extends Pick<PhoneRequest, 'id_status_case' | 'status'>>(requests: T[]): Record<PhoneGroupKey, T[]> {
  const groups: Record<PhoneGroupKey, T[]> = { attention: [], progress: [], closed: [] };
  for (const request of requests) groups[phoneGroupOf(request)].push(request);
  return groups;
}

export type RowMark = { kind: 'returned' | 'done' | 'cancelled' } | { kind: 'steps'; done: number; total: number } | { kind: 'unknown' };

export function rowMarkOf(request: Pick<PhoneRequest, 'id_status_case' | 'status'>, flow: RequestFlow | undefined): RowMark {
  const group = statusGroupOf(request.id_status_case, request.status);
  if (group !== 'pending') return { kind: group };
  return flow && flow.total > 0 ? { kind: 'steps', done: flow.done, total: flow.total } : { kind: 'unknown' };
}

/** Second line of an open request: the current step and who has it; without a flow, who handles the request. */
export function progressLine(request: Pick<PhoneRequest, 'user'>, flow: RequestFlow | undefined): string {
  const step = flow?.currentIndex ? flow.steps.find((s) => s.status === 'current') ?? flow.steps.find((s) => s.status === 'pending') : undefined;
  if (!step) return request.user?.trim() || 'Abierta';
  const [first, ...others] = step.assignees;
  if (!first) return step.name;
  return `${step.name} · ${first}${others.length > 0 ? ` y ${others.length} más` : ''}`;
}

/** «#4806» asks for that request only; any other text is a normal search. */
export function exactIdOf(search: string): string | null {
  return /^#\s*(\d+)$/.exec(search.trim())?.[1] ?? null;
}

/** Filters of the sheet that are on, with the state as one of them. */
export function phoneFilterCount(filters: ListFilters): number {
  return activeFilterCount({ ...filters, state: '' }) + (filters.status !== 'all' || filters.state ? 1 : 0);
}

/** The sheet has one state choice, so an exact state kept from the desktop panel is dropped. */
export function withPhoneState(filters: ListFilters, status: StatusGroup): ListFilters {
  return { ...filters, status, state: '' };
}
