/**
 * Agents with a voice bridge of their own. Each bridge polls with the key of its agent, so it only gets its own calls.
 * The second one is a testing pilot: it does not exist in the production database, so this entry opens nothing there.
 */
const VOICE_AGENTS: ReadonlySet<string> = new Set(['duo', 'duostrands']);

export function hasVoice(code: string | null | undefined): boolean {
  return typeof code === 'string' && VOICE_AGENTS.has(code);
}
