import { getAgentControlsAccess } from '../../../../lib/agent-controls/access';
import { instanceCompanies } from '../../../../lib/agent-access/companies';
import { badRequest, forbidden, jsonNoStore, resolveSessionUser, unauthorized } from '../../../../lib/chat/http';
import { notFound, talkFailure } from '../../../../lib/agent-talks/http';
import { readOrg, saveOrg } from '../../../../lib/agent-talks/org-store';
import { TOPICS, topicLabel, validatePermission } from '../../../../lib/agent-talks/rules';
import { noticesInstalled } from '../../../../lib/agent-talks/notices';
import { listReports, readReportExcerpts, readReportText } from '../../../../lib/agent-talks/report-store';
import { reportTopicLabel } from '../../../../lib/agent-talks/reports';
import { talkSettings, type TalkSettings } from '../../../../lib/agent-talks/settings';
import { activeAgents, listPermissions, listQuestions, readExcerpts, readTexts, savePermission } from '../../../../lib/agent-talks/store';

export const dynamic = 'force-dynamic';

interface Administrator { user: { id: string; email: string }; settings: TalkSettings }
const canEdit = (who: Administrator) => who.settings.editors.includes(who.user.id);
const canRead = (who: Administrator) => who.settings.readers.includes(who.user.id);
/** The reading was not recorded: the list goes out without the texts. */
const noTexts = (error: unknown) => void console.error('[chat] talks excerpts:', error);

/**
 * Who can ask whom, and the audit. Administrators only. The changes and the texts have their own shorter lists of people.
 *
 * GET ?before=120&beforeReport=9 → { agents[], topics[], companies[], permissions[], questions[], reports[], canReadTexts, canEdit, timeoutSeconds, openByDefault }
 * GET ?texts=1 → for a reader of texts, each question and report has also `excerpt`; recorded once. The page asks for it only when it shows the list
 * GET ?org=1 → the organization chart: { agents[], bosses, lines[], defaults?, topics[], history[], version, canEdit }. `defaults`: the pairs that are open without a row
 * POST { action: "permission", from, to | null, blocked, allTopics, topics[], maxPerDay, endsAt, confirmed }
 * POST { action: "org-save", bosses[], lines[], version, confirmed }   all the changes or none; 409 when another person saved first
 * POST { action: "texts", id } → { question, answer, textUntil }   recorded; a POST because it writes
 * POST { action: "report-text", id } → { text, textUntil }       recorded too
 */
async function requireAdministrator(): Promise<Administrator | Response> {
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
  const query = new URL(request.url).searchParams;
  const before = (name: string) => Number(query.get(name)) || null;
  try {
    if (query.get('org') === '1') return jsonNoStore({ ...(await readOrg(who.settings)), canEdit: canEdit(who) });
    const [agents, permissions, questions, reports] = await Promise.all([activeAgents(), listPermissions(), listQuestions(before('before')), listReports(before('beforeReport'), await noticesInstalled())]);
    // Another person never gets here, so no text leaves the database.
    const withTexts = query.get('texts') === '1' && canRead(who);
    const [asked, told] = withTexts ? await Promise.all([readExcerpts(questions.map((q) => q.id), who.user.email).catch(noTexts), readReportExcerpts(reports.map((r) => r.id), who.user.id).catch(noTexts)]) : [];
    return jsonNoStore({
      agents: agents.map(({ code, name, avatarUrl, avatarAt }) => ({ code, name, avatarUrl: avatarUrl ?? null, avatarVersion: avatarAt ? new Date(avatarAt).getTime() : null, canReceive: !who.settings.protectedAgents.includes(code.toLowerCase()) })),
      topics: TOPICS.map(({ id, label, byCompany, explicit }) => ({ id, label, byCompany, explicit })), companies: instanceCompanies(), permissions,
      questions: questions.map((q) => ({ ...q, topicLabel: topicLabel(q.topic), excerpt: asked?.get(q.id) })),
      reports: reports.map((r) => ({ ...r, topicLabel: reportTopicLabel(r.topic), excerpt: told?.get(r.id) })), canReadTexts: canRead(who), canEdit: canEdit(who), timeoutSeconds: who.settings.timeoutSeconds, openByDefault: who.settings.openByDefault,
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
    if (body?.action === 'texts' || body?.action === 'report-text') {
      if (!canRead(who)) return forbidden('Usted no puede leer estos textos.');
      const id = Number(body.id);
      const known = Number.isSafeInteger(id) && id > 0;
      const texts = !known ? null : body.action === 'texts' ? await readTexts(id, who.user.email) : await readReportText(id, who.user.id, await noticesInstalled());
      return texts ? jsonNoStore(texts) : notFound();
    }
    if (body?.action !== 'permission' && body?.action !== 'org-save') return badRequest('Acción desconocida.');
    if (!canEdit(who)) return forbidden('Usted puede ver estos permisos, pero no cambiarlos.');
    if (body.action === 'org-save') {
      if (body.confirmed !== true) return jsonNoStore({ error: 'Confirme los cambios del organigrama.', needsConfirmation: true }, { status: 409 });
      await saveOrg(body, who.settings, instanceCompanies(), who.user.email);
      return jsonNoStore({ ok: true });
    }
    const agents = await activeAgents();
    const input = validatePermission(body, agents.map((a) => a.code), who.settings.protectedAgents, instanceCompanies(), new Date(), who.settings.openByDefault);
    if ('error' in input) return badRequest(input.error);
    if (body.confirmed !== true) return jsonNoStore({ error: 'Confirme el cambio del permiso.', needsConfirmation: true }, { status: 409 });
    await savePermission(input.value, body.before, who.user.email);
    // The page needs the stored form to undo this change, and only this one.
    return jsonNoStore({ ok: true, saved: input.value });
  } catch (error) {
    return talkFailure(error);
  }
}
