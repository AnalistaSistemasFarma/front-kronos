'use client';

import { useSyncExternalStore } from 'react';

/**
 * Is an assistant SPEAKING? (2026-12-04) So its avatar switches to the
 * «speaking» version. Two sources:
 *
 *   - its VOICE NOTE is playing (ChatVoiceNotePlayer marks its code);
 *   - its voice is heard in the VOICE CALL (voice-call-browser measures the
 *     level of the incoming audio and marks the conversation; the direct
 *     thread registers which assistant owns that conversation).
 *
 * Browser memory only: nothing goes to the server.
 */
const voiceNotesByCode = new Map<string, number>();
const speakingConversations = new Set<number>();
const agentByConversation = new Map<number, string>();
const listeners = new Set<() => void>();
let version = 0;

function notify() {
  version += 1;
  for (const listener of listeners) listener();
}

/** A voice note of assistant `code` started (true) or stopped (false). */
export function markVoiceNote(code: string, playing: boolean) {
  if (!code) return;
  const count = (voiceNotesByCode.get(code) ?? 0) + (playing ? 1 : -1);
  if (count > 0) voiceNotesByCode.set(code, count);
  else voiceNotesByCode.delete(code);
  notify();
}

/** The assistant is (or stopped) being heard in this conversation's voice call. */
export function markCallVoice(conversationId: number | null, speaking: boolean) {
  if (conversationId === null) return;
  if (speaking === speakingConversations.has(conversationId)) return;
  if (speaking) speakingConversations.add(conversationId);
  else speakingConversations.delete(conversationId);
  notify();
}

/** The direct thread tells which assistant answers in its conversation (for the voice call). */
export function registerConversationAgent(conversationId: number, code: string) {
  if (agentByConversation.get(conversationId) === code) return;
  agentByConversation.set(conversationId, code);
  notify();
}

export function isAgentSpeaking(code: string): boolean {
  if (voiceNotesByCode.has(code)) return true;
  for (const id of speakingConversations) if (agentByConversation.get(id) === code) return true;
  return false;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAgentSpeaking(code: string): boolean {
  useSyncExternalStore(subscribe, () => version, () => 0);
  return code ? isAgentSpeaking(code) : false;
}
