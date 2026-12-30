import { badRequest, jsonNoStore, resolveSessionUser, unauthorized } from '../../../../lib/chat/http';
import { notFound, talkFailure } from '../../../../lib/agent-talks/http';
import { markSeen, noticesOf, sentReports } from '../../../../lib/agent-talks/notices';
import { talkSettings } from '../../../../lib/agent-talks/settings';

export const dynamic = 'force-dynamic';

const MAX_MESSAGES = 100;
const id = (n: number) => Number.isSafeInteger(n) && n > 0 && n < 2 ** 31;
const messagesOf = (values: unknown[]) => values.map(Number).filter(id).slice(0, MAX_MESSAGES);

/**
 * The texts of the reports that some chat messages mention, and the state of the reports that this person sent from a chat.
 * The messages have only a reference, so the text ends with its report.
 *
 * GET ?messages=10,11 → { notices: [{ idMessage, kind, reports[] }] }
 * GET ?sent=5         → { sent: [{ id, idMessage, toName, topicLabel, at, state, seenAt }] }   5 is a chat of this person
 * POST { seen: [10] } → { ok }   the person has the text in front
 *
 * api-auth-audit: permission noticesOf and markSeen use only the notices that this person got, with the access of now. sentReports uses only the reports of this person.
 */
export async function GET(request: Request) {
  const settings = talkSettings();
  if (!settings) return notFound();
  const user = await resolveSessionUser();
  if (!user) return unauthorized();
  const query = new URL(request.url).searchParams;
  try {
    if (query.has('sent')) {
      const idConversation = Number(query.get('sent'));
      return jsonNoStore({ sent: id(idConversation) ? await sentReports({ person: user.id, idConversation }, settings) : [] });
    }
    return jsonNoStore({ notices: await noticesOf(user, messagesOf((query.get('messages') ?? '').split(',')), settings) });
  } catch (error) {
    return talkFailure(error);
  }
}

export async function POST(request: Request) {
  const settings = talkSettings();
  if (!settings) return notFound();
  const user = await resolveSessionUser();
  if (!user) return unauthorized();
  const body = (await request.json().catch(() => null)) as { seen?: unknown } | null;
  if (!Array.isArray(body?.seen)) return badRequest('Faltan los mensajes.');
  try {
    await markSeen(user, messagesOf(body.seen), settings);
    return jsonNoStore({ ok: true });
  } catch (error) {
    return talkFailure(error);
  }
}
