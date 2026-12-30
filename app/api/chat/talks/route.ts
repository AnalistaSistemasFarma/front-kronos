import { getAgentControlsAccess } from '../../../../lib/agent-controls/access';
import { instanceCompanies } from '../../../../lib/agent-access/companies';
import { badRequest, forbidden, jsonNoStore, resolveSessionUser, unauthorized } from '../../../../lib/chat/http';
import { notFound, talkFailure } from '../../../../lib/agent-talks/http';
import { TOPICS, topicLabel, validatePermission } from '../../../../lib/agent-talks/rules';
import { talkSettings, type TalkSettings } from '../../../../lib/agent-talks/settings';
import { activeAgents, listPermissions, listQuestions, readTexts, savePermission } from '../../../../lib/agent-talks/store';

export const dynamic = 'force-dynamic';

/**
 * Who can ask whom, and the audit. Administrators only. The texts have their own shorter list of people.
 *
 * GET ?before=120 → { agents[], topics[], companies[], permissions[], questions[], canReadTexts }
 * POST { action: "permission", from, to | null, blocked, allTopics, topics[], maxPerDay, endsAt, confirmed }
 * POST { action: "texts", id } → { question, answer, textUntil }   recorded; a POST because it writes
 */
async function requireAdministrator(): Promise<{ user: { id: string; email: string }; settings: TalkSettings } | Response> {
  const settings = talkSettings();
  if (!settings) return notFound();
  const user = await resolveSessionUser();
  if (!user) return unauthorized();
  if (!(await getAgentControlsAccess(user.email))?.canManage) return forbidden('Solo un administrador ve y cambia estos permisos.');
  return { user, settings };
}

export async function GET(request: Request) {
  const who = await requireAdministrator();
  if (who instanceof Response) return who;
  const before = Number(new URL(request.url).searchParams.get('before')) || null;
  try {
    const [agents, permissions, questions] = await Promise.all([activeAgents(), listPermissions(), listQuestions(before)]);
    return jsonNoStore({
      agents: agents.map(({ code, name }) => ({ code, name, canReceive: !who.settings.protectedAgents.includes(code.toLowerCase()), canHoldGeneral: who.settings.generalAgents.includes(code.toLowerCase()) })),
      topics: TOPICS.map(({ id, label, byCompany }) => ({ id, label, byCompany })), companies: instanceCompanies(), permissions,
      questions: questions.map((q) => ({ ...q, topicLabel: topicLabel(q.topic) })), canReadTexts: who.settings.readers.includes(who.user.id),
    });
  } catch (error) {
    return talkFailure(error);
  }
}

export async function POST(request: Request) {
  const who = await requireAdministrator();
  if (who instanceof Response) return who;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  try {
    if (body?.action === 'texts') {
      if (!who.settings.readers.includes(who.user.id)) return forbidden('Usted no puede leer estos textos.');
      const id = Number(body.id);
      const texts = Number.isSafeInteger(id) && id > 0 ? await readTexts(id, who.user.email) : null;
      return texts ? jsonNoStore(texts) : notFound();
    }
    if (body?.action !== 'permission') return badRequest('Acción desconocida.');
    const agents = await activeAgents();
    const input = validatePermission(body, agents.map((a) => a.code), who.settings.protectedAgents, who.settings.generalAgents, instanceCompanies(), new Date());
    if ('error' in input) return badRequest(input.error);
    if (body.confirmed !== true) return jsonNoStore({ error: 'Confirme el cambio del permiso.', needsConfirmation: true }, { status: 409 });
    await savePermission(input.value, who.user.email);
    return jsonNoStore({ ok: true });
  } catch (error) {
    return talkFailure(error);
  }
}
