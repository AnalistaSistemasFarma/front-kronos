import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { getAgentControlsAccess, type AgentControlsAccess } from '../../../../lib/agent-controls/access';
import { brandText } from '../../../../lib/brand/config';
import { blockingRule, evaluate, SWITCH_REASON, switchRules, TURNS_MAX, validateRule } from '../../../../lib/agent-controls/engine';
import { validateGrant } from '../../../../lib/agent-controls/grant-rules';
import { createGrant, endGrant, readGrants } from '../../../../lib/agent-controls/grant-store';
import { validateLink } from '../../../../lib/agent-controls/link-rules';
import { createLink, endLink, readLinks } from '../../../../lib/agent-controls/link-store';
import { isAccess, validateLoan, validateSpace } from '../../../../lib/agent-controls/memory-rules';
import { createLoan, createSpace, endLoan, readMemory, setMember } from '../../../../lib/agent-controls/memory-store';
import {
  AgentControlsError, disableRules, findControls, listAuthors, listControls, listHistory, listPeople, listRules, readConnectionSnapshot, saveRule, saveSettings,
} from '../../../../lib/agent-controls/store';
import { personOfAlias, viewerScope } from '../../../../lib/agent-controls/viewer';
import { authOptions } from '../../auth/[...nextauth]/route';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };
const fail = (error: string, status: number, extra: object = {}) => NextResponse.json({ error, ...extra }, { status, ...NO_STORE });

/**
 * «Controles del agente». An administrator with the permission to change them sees and changes everything.
 * A person with the permission to view only looks, and only at the agents of the companies where it was given.
 *
 * GET              → { agents[], canManage }
 * GET ?agent=CODE  → { agent, rules[], history[], blocks[], people[], canManage }
 *                    Who only looks gets no e-mail, no connections and nothing of agents outside its companies.
 * GET ?view=connections → { snapshot } what the other agents reach. Only who may change them: it names mailboxes.
 * POST { agent, action, ... }
 *   action "test"     { person, tool, company }        → the decision, with the engine of the runtime. Saves nothing.
 * Only who may change them:
 *   action "settings" { revision, enabled, turnsPerDay, deciderEnabled }
 *   action "switch"   { revision, target_kind, target, company, on, confirmed? }
 *   action "rule"     { revision, rule, replaces?, confirmed? }
 *   action "disable"  { revision, id, confirmed? }
 *   action "memory-space"    { name, kind }
 *   action "memory-member"   { space, access: read | write | null, confirmed? }   the agent enters, changes or leaves
 *   action "memory-loan"     { borrower, topics, access, endsAt, reason, confirmed? }   the agent lends
 *   action "memory-loan-end" { id }
 *   action "link-add"        { to, areas, companies, mode, maxPerDay, endsAt, reason, confirmed? }   the agent may ask another one
 *   action "link-end"        { id }
 *   action "grant-add"       { resource, folder?, access, endsAt?, reason, confirmed? }   opens a site or a folder, under the ceiling of the agent
 *   action "grant-end"       { id }
 * Anything that gives access back needs confirmed: true.
 */
async function requireAgentControlsAccess(): Promise<(AgentControlsAccess & { email: string }) | NextResponse> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) return fail('No autorizado', 401);
  const access = await getAgentControlsAccess(email);
  if (!access) return fail(brandText('No tiene permiso para ver los controles de los agentes. Pídalo a un administrador de SynerLink.'), 403);
  return { ...access, email };
}

const needsConfirmation = (error: string) => fail(error, 409, { needsConfirmation: true });

function failure(error: unknown) {
  if (error instanceof AgentControlsError) return fail(error.message, error.status);
  console.error('[agent-controls]', error);
  return fail('No se pudo completar la acción. Intente de nuevo.', 500);
}

/** Shared memory. Leaving a space or ending a loan applies at once; anything that opens memory asks first. */
async function changeMemory(idAgent: number, code: string, body: Record<string, unknown>, actor: string): Promise<NextResponse | null> {
  if (body.action === 'memory-space') {
    const space = validateSpace(body);
    if ('error' in space) return fail(space.error, 400);
    await createSpace(idAgent, space.value, actor);
  } else if (body.action === 'memory-member') {
    if (typeof body.space !== 'string' || (body.access !== null && !isAccess(body.access))) return fail('Solicitud no válida.', 400);
    if (body.access !== null && body.confirmed !== true) return needsConfirmation('El agente podrá usar las notas de ese espacio. Confírmelo.');
    await setMember(idAgent, body.space, body.access, actor);
  } else if (body.action === 'memory-loan') {
    const loan = validateLoan(code, body);
    if ('error' in loan) return fail(loan.error, 400);
    if (body.confirmed !== true) return needsConfirmation('Otro agente podrá usar esos temas. Confírmelo.');
    await createLoan(idAgent, loan.value, actor);
  } else if (body.action === 'memory-loan-end') {
    if (!Number.isInteger(body.id)) return fail('Solicitud no válida.', 400);
    await endLoan(idAgent, Number(body.id), actor);
  } else {
    return fail('Acción desconocida.', 400);
  }
  return null;
}

export async function GET(request: Request) {
  const who = await requireAgentControlsAccess();
  if (who instanceof NextResponse) return who;
  try {
    const query = new URL(request.url).searchParams;
    if (query.get('view') === 'connections') {
      if (!who.canManage) return fail('Solo una persona con el permiso "Controles del agente (cambiar)" ve las conexiones de los demás agentes.', 403);
      return NextResponse.json({ snapshot: await readConnectionSnapshot() }, NO_STORE);
    }
    const code = query.get('agent');
    if (!code) return NextResponse.json({ agents: (await listControls(who.companyIds)).map(({ code, name, enabled }) => ({ code, name, enabled })), canManage: who.canManage }, NO_STORE);
    const agent = await findControls(code, who.companyIds);
    const [rules, history, people, memory, links, resources] = await Promise.all([listRules(agent.idAgent), listHistory(agent.idAgent), who.canManage ? listPeople() : [], readMemory(agent.idAgent), readLinks(agent.idAgent), readGrants(agent.idAgent)]);
    const makers = who.canManage ? [] : [...(memory?.loans ?? []), ...(links?.links ?? []), ...(resources?.grants ?? [])].map((x) => x.createdBy);
    const authors = await listAuthors([agent.updatedBy, ...rules.map((r) => r.created_by), ...history.history.map((h) => String((h as { changed_by?: string }).changed_by ?? '')), ...makers]);
    const data = { agent, rules, ...history, authors, people, memory, links, resources, canManage: who.canManage };
    if (who.canManage) return NextResponse.json(data, NO_STORE);
    const visible = (await listControls(who.companyIds)).map((a) => a.code);
    return NextResponse.json(viewerScope(data, visible), NO_STORE);
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  const who = await requireAgentControlsAccess();
  if (who instanceof NextResponse) return who;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.agent !== 'string') return fail('Solicitud no válida.', 400);
  try {
    if (body.action !== 'test' && !who.canManage) return fail('Su permiso es solo para ver. Los cambios los hace una persona con el permiso "Controles del agente (cambiar)".', 403);
    const actor = who.email;
    const agent = await findControls(body.agent, who.companyIds);
    if (!agent.catalog && body.action !== 'settings') return fail('El agente todavía no ha publicado su política base.', 409);
    if (body.action === 'test') {
      const company = body.company ? String(body.company) : null;
      const answer = evaluate(agent.catalog!, await listRules(agent.idAgent), { person: who.canManage ? String(body.person ?? '') : personOfAlias(agent.catalog!, String(body.person ?? '')), tool: String(body.tool ?? ''), company });
      return NextResponse.json({ answer, enabled: agent.enabled }, NO_STORE);
    }
    if (typeof body.action === 'string' && body.action.startsWith('memory-')) {
      const failed = await changeMemory(agent.idAgent, agent.code, body, actor);
      return failed ?? NextResponse.json({ ok: true }, NO_STORE);
    }
    if (body.action === 'link-add') {
      const state = await readLinks(agent.idAgent);
      if (!state) return fail('Los enlaces entre agentes todavía no están instalados en este ambiente.', 503);
      const link = validateLink(agent.code, state.targets, body);
      if ('error' in link) return fail(link.error, 400);
      if (body.confirmed !== true) return needsConfirmation('Este agente podrá preguntarle a otro. Confírmelo.');
      await createLink(agent.idAgent, link.value, actor);
      return NextResponse.json({ ok: true }, NO_STORE);
    }
    if (body.action === 'link-end') {
      if (!Number.isInteger(body.id)) return fail('Solicitud no válida.', 400);
      await endLink(agent.idAgent, Number(body.id), actor);
      return NextResponse.json({ ok: true }, NO_STORE);
    }
    if (body.action === 'grant-add') {
      const state = await readGrants(agent.idAgent);
      if (!state) return fail('Los permisos por recurso todavía no están instalados en este ambiente.', 503);
      const grant = validateGrant(agent.catalog?.grantable, state.directory, body);
      if ('error' in grant) return fail(grant.error, 400);
      if (body.confirmed !== true) return needsConfirmation('El agente podrá usar ese recurso. Confírmelo.');
      await createGrant(agent.idAgent, grant.value, actor);
      return NextResponse.json({ ok: true }, NO_STORE);
    }
    if (body.action === 'grant-end') {
      if (!Number.isInteger(body.id)) return fail('Solicitud no válida.', 400);
      await endGrant(agent.idAgent, Number(body.id), actor);
      return NextResponse.json({ ok: true }, NO_STORE);
    }
    const revision = Number(body.revision);
    if (!Number.isInteger(revision)) return fail('Falta la versión de los controles.', 400);
    if (body.action === 'settings') {
      const { enabled, turnsPerDay, deciderEnabled } = body;
      if (typeof enabled !== 'boolean' || typeof deciderEnabled !== 'boolean') return fail('Solicitud no válida.', 400);
      if (typeof turnsPerDay !== 'number' || !Number.isInteger(turnsPerDay) || turnsPerDay < 0 || turnsPerDay > TURNS_MAX) {
        return fail(`El tope diario va de 0 a ${TURNS_MAX} turnos.`, 400);
      }
      await saveSettings(agent, revision, { enabled, turnsPerDay, deciderEnabled }, actor);
    } else if (body.action === 'rule') {
      const parsed = validateRule(agent.catalog!, body.rule as Record<string, unknown> | null);
      if ('error' in parsed) return fail(parsed.error, 400);
      if (parsed.value.person !== '*' && !(await listPeople()).some((p) => p.email === parsed.value.person)) return fail(brandText('Esa persona no existe o está inactiva en SynerLink.'), 400);
      const old = body.replaces ? (await listRules(agent.idAgent)).find((x) => x.id === Number(body.replaces)) : undefined;
      const loosens = parsed.value.effect === 'allow' || (old !== undefined && old.effect !== 'allow');
      if (loosens && body.confirmed !== true) return needsConfirmation('Este cambio puede devolver accesos. Confírmelo.');
      await saveRule(agent.idAgent, revision, parsed.value, body.replaces ? Number(body.replaces) : null, actor);
    } else if (body.action === 'switch') {
      const rules = await listRules(agent.idAgent);
      const parsed = validateRule(agent.catalog!, {
        person: '*', target_kind: body.target_kind, target: body.target, company: body.company, access: '*', effect: 'deny', reason: SWITCH_REASON,
      });
      if ('error' in parsed) return fail(parsed.error, 400);
      const own = switchRules(rules, parsed.value);
      if (body.on === false) {
        if (own.length) return fail('Ese permiso ya está revocado.', 409);
        await saveRule(agent.idAgent, revision, parsed.value, null, actor);
      } else if (body.on === true) {
        const wider = blockingRule(agent.catalog!, rules.filter((x) => !own.includes(x)), parsed.value);
        if (!own.length) return fail(wider ? `Lo bloquea la regla ${wider.id}, que es más amplia. Retire esa regla.` : 'Ese permiso no está revocado.', 409);
        if (body.confirmed !== true) return needsConfirmation('Restaurar un permiso necesita confirmación.');
        await disableRules(agent.idAgent, revision, own, actor);
      } else {
        return fail('Solicitud no válida.', 400);
      }
    } else if (body.action === 'disable') {
      const rule = (await listRules(agent.idAgent)).find((x) => x.id === Number(body.id));
      if (!rule) return fail('Esa regla ya no está activa.', 404);
      if (rule.effect !== 'allow' && body.confirmed !== true) return needsConfirmation('Retirar esta regla devuelve accesos. Confírmelo.');
      await disableRules(agent.idAgent, revision, [rule], actor);
    } else {
      return fail('Acción desconocida.', 400);
    }
    return NextResponse.json({ ok: true, revision: revision + 1 }, NO_STORE);
  } catch (error) {
    return failure(error);
  }
}
