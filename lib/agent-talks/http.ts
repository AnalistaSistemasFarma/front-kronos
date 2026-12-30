import 'server-only';
import { authenticateAgent, type ChatAgentIdentity } from '../chat/agent-auth';
import { extractBearer } from '../chat/agent-keys';
import { jsonNoStore, serverError, unauthorized } from '../chat/http';
import { talkSettings, type TalkSettings } from './settings';
import { TalkError } from './store';

type Handler = (context: { agent: ChatAgentIdentity; key: string; settings: TalkSettings; body: Record<string, unknown> | null }) => Promise<Response>;

export const notFound = () => jsonNoStore({ error: 'Not found' }, { status: 404 });

export function talkFailure(error: unknown) {
  if (error instanceof TalkError) return jsonNoStore({ error: error.message }, { status: error.status });
  return serverError('agent-talks', error);
}

/** The agent is always the one of the key. Only the key of the chat: the bridge of the projects cannot ask or answer. */
export async function withAuthorizedAgent(request: Request, handler: Handler): Promise<Response> {
  const settings = talkSettings();
  if (!settings) return notFound();
  const agent = await authenticateAgent(request);
  const key = extractBearer(request.headers.get('authorization'));
  if (!agent || !key || agent.scope !== 'channel') return unauthorized();
  try {
    const body = request.method === 'POST' ? ((await request.json().catch(() => null)) as Record<string, unknown> | null) : null;
    return await handler({ agent, key, settings, body });
  } catch (error) {
    return talkFailure(error);
  }
}

const MAX_WAIT_MS = 25_000;
const TICK_MS = 1_000;

/** Repeats `read` until it gives something, the time ends or the caller leaves. */
export async function longPoll<T>(request: Request, read: () => Promise<T | null>): Promise<T | null> {
  const wanted = Number(new URL(request.url).searchParams.get('wait') ?? 0) * 1000;
  const deadline = Date.now() + Math.min(Number.isFinite(wanted) ? Math.max(wanted, 0) : 0, MAX_WAIT_MS);
  for (;;) {
    const found = await read();
    if (found !== null || request.signal.aborted || Date.now() + TICK_MS > deadline) return found;
    await new Promise((done) => setTimeout(done, TICK_MS));
    if (request.signal.aborted) return null;
  }
}
