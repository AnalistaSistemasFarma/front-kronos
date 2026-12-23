import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { checkAdminPrivileges } from '../../../../lib/access-control';
import { evaluate, TURNS_MAX, validateRule } from '../../../../lib/agent-controls/engine';
import {
  AgentControlsError, disableRule, findControls, listControls, listHistory, listPeople, listRules, saveRule, saveSettings,
} from '../../../../lib/agent-controls/store';
import { authOptions } from '../../auth/[...nextauth]/route';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };
const fail = (error: string, status: number, extra: object = {}) => NextResponse.json({ error, ...extra }, { status, ...NO_STORE });

/**
 * «Controles del agente». Administrators only, in every method.
 *
 * GET              → { agents[] }
 * GET ?agent=CODE  → { agent, rules[], history[], blocks[], people[] }
 * POST { agent, action, ... }
 *   action "test"     { person, tool, company }        → the decision, with the engine of the runtime. Saves nothing.
 *   action "settings" { revision, enabled, turnsPerDay, deciderEnabled }
 *   action "rule"     { revision, rule, replaces?, confirmed? } → an "allow" needs confirmed: true.
 *   action "disable"  { revision, id }
 */
async function requireAdmin(): Promise<string | NextResponse> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) return fail('No autorizado', 401);
  if (!(await checkAdminPrivileges(email))) return fail('Solo un administrador de SynerLink puede ver los controles de los agentes.', 403);
  return email;
}

function failure(error: unknown) {
  if (error instanceof AgentControlsError) return fail(error.message, error.status);
  console.error('[agent-controls]', error);
  return fail('No se pudo completar la acción. Intente de nuevo.', 500);
}

export async function GET(request: Request) {
  const actor = await requireAdmin();
  if (actor instanceof NextResponse) return actor;
  try {
    const code = new URL(request.url).searchParams.get('agent');
    if (!code) return NextResponse.json({ agents: (await listControls()).map(({ code, name, enabled }) => ({ code, name, enabled })) }, NO_STORE);
    const agent = await findControls(code);
    const [rules, history, people] = await Promise.all([listRules(agent.idAgent), listHistory(agent.idAgent), listPeople()]);
    return NextResponse.json({ agent, rules, ...history, people }, NO_STORE);
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  const actor = await requireAdmin();
  if (actor instanceof NextResponse) return actor;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.agent !== 'string') return fail('Solicitud no válida.', 400);
  try {
    const agent = await findControls(body.agent);
    if (!agent.catalog && body.action !== 'settings') return fail('El agente todavía no ha publicado su política base.', 409);
    if (body.action === 'test') {
      const company = body.company ? String(body.company) : null;
      const answer = evaluate(agent.catalog!, await listRules(agent.idAgent), { person: String(body.person ?? ''), tool: String(body.tool ?? ''), company });
      return NextResponse.json({ answer, enabled: agent.enabled }, NO_STORE);
    }
    const revision = Number(body.revision);
    if (!Number.isInteger(revision)) return fail('Falta la versión de los controles.', 400);
    if (body.action === 'settings') {
      const { enabled, turnsPerDay, deciderEnabled } = body;
      if (typeof enabled !== 'boolean' || typeof deciderEnabled !== 'boolean') return fail('Solicitud no válida.', 400);
      if (typeof turnsPerDay !== 'number' || !Number.isInteger(turnsPerDay) || turnsPerDay < 0 || turnsPerDay > TURNS_MAX) {
        return fail(`El tope diario va de 0 a ${TURNS_MAX} turnos. Un tope mayor se cambia en el código del agente.`, 400);
      }
      await saveSettings(agent, revision, { enabled, turnsPerDay, deciderEnabled }, actor);
    } else if (body.action === 'rule') {
      const parsed = validateRule(agent.catalog!, body.rule as Record<string, unknown> | null);
      if ('error' in parsed) return fail(parsed.error, 400);
      if (parsed.value.person !== '*' && !(await listPeople()).some((p) => p.email === parsed.value.person)) return fail('Esa persona no existe o está inactiva en SynerLink.', 400);
      if (parsed.value.effect === 'allow' && body.confirmed !== true) return fail('Un permiso nuevo necesita una segunda confirmación.', 409, { needsConfirmation: true });
      await saveRule(agent.idAgent, revision, parsed.value, body.replaces ? Number(body.replaces) : null, actor);
    } else if (body.action === 'disable') {
      await disableRule(agent.idAgent, revision, Number(body.id), actor);
    } else {
      return fail('Acción desconocida.', 400);
    }
    return NextResponse.json({ ok: true, revision: revision + 1 }, NO_STORE);
  } catch (error) {
    return failure(error);
  }
}
