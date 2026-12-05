'use client';

import { useSyncExternalStore } from 'react';
import { avatarUrlWithState } from '../avatar/agent-states';
import { isNotionAvatarUrl } from '../avatar/urls';

/**
 * Is an assistant showing its GRATEFUL gesture? (2026-12-05) The person just
 * thanked it (lib/chat/gratitude.ts): its avatar switches to the «grateful»
 * version for ~3 s and then goes back to its usual state (or to thinking, if
 * it started working meanwhile). Browser memory only.
 */
export const GRATEFUL_MS = 3000;

const untilByCode = new Map<string, number>();
/** Play token of the gesture on screen (goes in the image URL, see agentGratefulPlay). */
const playByCode = new Map<string, string>();
/** Token the NEXT gesture will use: its image is prefetched ahead of time. */
const nextPlayByCode = new Map<string, string>();
const prefetched = new Set<string>();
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
  playByCode.set(code, nextPlayToken(code));
  nextPlayByCode.delete(code);
  const previous = timers.get(code);
  if (previous) clearTimeout(previous);
  timers.set(
    code,
    setTimeout(() => {
      untilByCode.delete(code);
      playByCode.delete(code);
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

function nextPlayToken(code: string): string {
  let token = nextPlayByCode.get(code);
  if (!token) {
    token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    nextPlayByCode.set(code, token);
  }
  return token;
}

/**
 * Play token of the current gesture, or null. The drawn avatar adds it to the
 * image URL (`&play=`): the browser keeps one animation timeline per SVG image
 * URL, so without it a second «gracias» would show the thumbs-up already gone.
 */
export function agentGratefulPlay(code: string): string | null {
  return isAgentGrateful(code) ? playByCode.get(code) ?? null : null;
}

/** URL of the grateful drawing for a play token (null for photos: they use a CSS badge). */
export function gratefulAvatarUrl(src: string | null, token: string): string | null {
  if (!src || !isNotionAvatarUrl(src)) return null;
  return `${avatarUrlWithState(src, 'grateful')}&play=${token}`;
}

/**
 * Warms the HTTP cache with the image the NEXT gesture will use (2026-12-05),
 * so its entry animation is not delayed by the download (~0.3 s). `fetch`, not
 * `new Image()`: it only stores the response (cached for a year, immutable)
 * and does not start the SVG animation timeline early.
 */
export function prefetchGratefulAvatar(code: string, src: string | null): void {
  if (!code || typeof fetch === 'undefined') return;
  const url = gratefulAvatarUrl(src, nextPlayToken(code));
  if (!url || prefetched.has(url)) return;
  prefetched.add(url);
  fetch(url, { credentials: 'same-origin' }).catch(() => prefetched.delete(url));
}
