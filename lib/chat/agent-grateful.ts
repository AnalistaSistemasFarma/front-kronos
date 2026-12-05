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
const sinceByCode = new Map<string, number>();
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
  const now = Date.now();
  untilByCode.set(code, now + ms);
  sinceByCode.set(code, now);
  const previous = timers.get(code);
  if (previous) clearTimeout(previous);
  timers.set(
    code,
    setTimeout(() => {
      untilByCode.delete(code);
      sinceByCode.delete(code);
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

/**
 * When the current gesture started (ms), or null. The drawn avatar adds it to
 * the image URL: the browser keeps one animation timeline per SVG image URL,
 * so without it a second «gracias» would show the thumbs-up already gone.
 */
export function agentGratefulSince(code: string): number | null {
  return isAgentGrateful(code) ? sinceByCode.get(code) ?? null : null;
}
