'use client';

import { useSyncExternalStore } from 'react';

/**
 * Is an assistant showing its GRATEFUL gesture? (2026-12-05) The person just
 * thanked it (lib/chat/gratitude.ts): its avatar switches to the «grateful»
 * version for ~3 s and then goes back to its usual state (or to thinking, if
 * it started working meanwhile). Browser memory only.
 */
export const GRATEFUL_MS = 3000;

const untilByCode = new Map<string, number>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
let version = 0;

function notify() {
  version += 1;
  for (const listener of listeners) listener();
}

/** Assistant `code` was just thanked: show the gesture for `ms`. */
export function markAgentGrateful(code: string, ms = GRATEFUL_MS) {
  if (!code) return;
  untilByCode.set(code, Date.now() + ms);
  const previous = timers.get(code);
  if (previous) clearTimeout(previous);
  timers.set(
    code,
    setTimeout(() => {
      untilByCode.delete(code);
      timers.delete(code);
      notify();
    }, ms)
  );
  notify();
}

export function isAgentGrateful(code: string): boolean {
  const until = untilByCode.get(code);
  return until !== undefined && until > Date.now();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAgentGrateful(code: string): boolean {
  useSyncExternalStore(subscribe, () => version, () => 0);
  return code ? isAgentGrateful(code) : false;
}
