'use client';

import { useSyncExternalStore } from 'react';
import type { ChatStatusDto } from './client';

/**
 * LIVE status of the agent in the open direct thread (2026-12-05).
 *
 * The header (ChatWorkspace) read the agent status from the conversation list,
 * which refreshes much more slowly than the open thread: the activity
 * indicator already showed «analyzing» while the header avatar stayed idle.
 * The direct thread publishes its live status here and the header prefers it.
 * Browser memory only.
 */
const liveByAgent = new Map<number, ChatStatusDto | null>();
const listeners = new Set<() => void>();
let version = 0;

export function publishLiveAgentStatus(agentId: number, status: ChatStatusDto | null) {
  liveByAgent.set(agentId, status);
  version += 1;
  for (const listener of listeners) listener();
}

/** The thread closed: the header goes back to the conversation list status. */
export function clearLiveAgentStatus(agentId: number) {
  if (!liveByAgent.delete(agentId)) return;
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Live status when the thread is open; `undefined` when there is none. */
export function useLiveAgentStatus(agentId: number | null | undefined): ChatStatusDto | null | undefined {
  useSyncExternalStore(subscribe, () => version, () => 0);
  if (agentId === null || agentId === undefined || !liveByAgent.has(agentId)) return undefined;
  return liveByAgent.get(agentId) ?? null;
}
