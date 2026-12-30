import { badRequest, jsonNoStore, resolveSessionUser, unauthorized } from '../../../../lib/chat/http';
import { notFound, talkFailure } from '../../../../lib/agent-talks/http';
import { isChoice, topicLabel } from '../../../../lib/agent-talks/rules';
import { talkSettings } from '../../../../lib/agent-talks/settings';
import { cardsOf, decideCard } from '../../../../lib/agent-talks/store';

export const dynamic = 'force-dynamic';

/**
 * Authorizations that wait for the person that answers for an agent. The decision comes only from this endpoint with the session of
 * that person: never from the text of a chat and never from a model.
 *
 * GET → { cards[] }    POST { card, hash, choice: once | always | no }
 *
 * api-auth-audit: permission cardsOf and decideCard filter by the owner of the agent that answers.
 */
export async function GET() {
  if (!talkSettings()) return notFound();
  const user = await resolveSessionUser();
  if (!user) return unauthorized();
  try {
    return jsonNoStore({ cards: (await cardsOf(user.email)).map((c) => ({ ...c, topicLabel: topicLabel(c.topic) })) });
  } catch (error) {
    return talkFailure(error);
  }
}

export async function POST(request: Request) {
  const settings = talkSettings();
  if (!settings) return notFound();
  const user = await resolveSessionUser();
  if (!user) return unauthorized();
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const card = Number(body?.card);
  if (!Number.isSafeInteger(card) || card < 1 || typeof body?.hash !== 'string' || !isChoice(body.choice)) return badRequest('Solicitud no válida.');
  try {
    await decideCard(user.email, card, body.hash, body.choice, settings);
    return jsonNoStore({ ok: true });
  } catch (error) {
    return talkFailure(error);
  }
}
