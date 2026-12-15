/**
 * AVATAR STATES of a chat assistant (2026-12-04): the lightweight part, without
 * the drawing catalog, so the browser chat bundle can use it.
 *
 * Request from Nicolás Rivera: generate versions of the agent's avatar
 * thinking, writing, analyzing (and speaking), and switch to them while the
 * agent works.
 *
 * Where each state comes from:
 *   - thinking:  agent status `thinking`;
 *   - writing:   `thinking` with a drafting label («✍️ Redactando la respuesta…»);
 *   - analyzing: status `tool` (querying tools, SAP, files…);
 *   - speaking:  its voice note is playing, or its voice is heard in the voice call;
 *   - grateful:  the person just thanked it (2026-12-05, lib/chat/gratitude.ts):
 *                for ~3 s after sending «gracias», «mil gracias», 🙏…;
 *   - idle:      anything else (including a stale «working», see describeAgentStatus).
 */
import { isNotionAvatarUrl } from './urls';

export const AVATAR_STATES = ['idle', 'thinking', 'writing', 'analyzing', 'speaking', 'grateful'] as const;
export type AvatarState = (typeof AVATAR_STATES)[number];

/** Text shown to people (Spanish UI). */
export const AVATAR_STATE_LABEL: Readonly<Record<AvatarState, string>> = {
  idle: 'En reposo',
  thinking: 'Pensando',
  writing: 'Escribiendo',
  analyzing: 'Analizando',
  speaking: 'Hablando',
  grateful: 'Agradecido',
};

export function parseAvatarState(value: unknown): AvatarState | null {
  return typeof value === 'string' && (AVATAR_STATES as readonly string[]).includes(value) ? (value as AvatarState) : null;
}

/** Status labels that mean «drafting the answer» (agents send them in Spanish). */
const DRAFTING = /redact|escrib|✍/i;

/** Avatar state from the agent's chat status (speaking is handled apart). */
export function avatarStateFromStatus(status: { state: string; label?: string | null } | null | undefined): AvatarState {
  if (!status) return 'idle';
  if (status.state === 'tool') return 'analyzing';
  if (status.state === 'thinking') return DRAFTING.test(status.label ?? '') ? 'writing' : 'thinking';
  return 'idle';
}

/**
 * URL of the Notion-style avatar in a state: the same image with `state=`.
 * Uploaded photos have no drawn versions: the chat paints an animated badge
 * on top of them instead (AgentAvatar).
 */
export function avatarUrlWithState(url: string, state: AvatarState): string {
  if (state === 'idle' || !isNotionAvatarUrl(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}state=${state}`;
}
