import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { instanceCompanies } from '../../../../../lib/agent-access/companies';
import { decide, type AccessRule } from '../../../../../lib/agent-access/engine';
import { RUNTIMES, TEMPLATES, validateAccessRule } from '../../../../../lib/agent-access/rules';
import {
  AccessError, addAccessRule, confirmOwner, decideProposal, endAccessRule, listAccessAgents, listAccessExtras, listAccessRules, saveAccessProfile,
} from '../../../../../lib/agent-access/store';
import { getAgentControlsAccess } from '../../../../../lib/agent-controls/access';
import { listAuthors } from '../../../../../lib/agent-controls/store';
import { authOptions } from '../../../auth/[...nextauth]/route';
import { brandText } from '../../../../../lib/brand/config';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };
const fail = (error: string, status: number, extra: object = {}) => NextResponse.json({ error, ...extra }, { status, ...NO_STORE });

/**
 * Permissions of every agent. Administrators only: it names owners and authorized people of all companies.
 *
 * GET  → { companies[], agents[], rules[], proposals[], history[], authors }
 * POST { action, ... }
 *   "rule-add"  { scope, key, person?, target_kind, target, company, effect, ends_at?, reason, confirmed? }
 *   "rule-end"  { id, confirmed? }
 *   "profile"   { agent, template, area, runtime, confirmed? }
 *   "proposal"  { id, accept, confirmed? }
 *   "owner"     { agent, confirmed? }   confirms the owner taken from existing records
 * Anything that can give access needs confirmed: true.
 */
async function requireAdministrator(): Promise<string | NextResponse> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) return fail('No autorizado', 401);
  const access = await getAgentControlsAccess(email);
  if (!access?.canManage) return fail(brandText('Solo un administrador de SynerLink ve y cambia los permisos de todos los agentes.'), 403);
  return email;
}

function failure(error: unknown) {
  if (error instanceof AccessError) return fail(error.message, error.status);
  console.error('[agent-access]', error);
  return fail('No se pudo completar la acción. Intente de nuevo.', 500);
}

const needsConfirmation = (error: string) => fail(error, 409, { needsConfirmation: true });

export async function GET() {
  const who = await requireAdministrator();
  if (who instanceof NextResponse) return who;
  try {
    const [agents, rules, extras] = await Promise.all([listAccessAgents(), listAccessRules(), listAccessExtras()]);
    const authors = await listAuthors([...rules.map((r) => r.created_by), ...extras.history.map((h) => h.changed_by)]);
    return NextResponse.json({ companies: instanceCompanies(), agents, rules, ...extras, authors }, NO_STORE);
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  const who = await requireAdministrator();
  if (who instanceof NextResponse) return who;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail('Solicitud no válida.', 400);
  try {
    const confirmed = body.confirmed === true;
    if (body.action === 'rule-add') {
      const agents = await listAccessAgents();
      const rule = validateAccessRule(body, agents.map((a) => a.agent), new Date(), instanceCompanies());
      if ('error' in rule) return fail(rule.error, 400);
      if (rule.value.effect !== 'deny' && !confirmed) return needsConfirmation('Esta regla puede dar acceso. Confírmela.');
      await addAccessRule(rule.value, who);
    } else if (body.action === 'rule-end') {
      const rule = (await listAccessRules()).find((r) => r.id === body.id);
      if (!rule) return fail('Esa regla ya no está activa.', 404);
      if (rule.effect !== 'allow' && !confirmed) return needsConfirmation('Retirar esta regla puede devolver accesos. Confírmelo.');
      await endAccessRule(rule, who);
    } else if (body.action === 'profile') {
      const agent = (await listAccessAgents()).find((a) => a.agent === body.agent);
      if (!agent) return fail('Ese agente no está activo.', 404);
      const template = body.template ? String(body.template) : null;
      const runtime = String(body.runtime ?? 'unknown');
      if ((template && !TEMPLATES[template]) || !RUNTIMES[runtime]) return fail('Solicitud no válida.', 400);
      if (template !== agent.template && !confirmed) return needsConfirmation('Cambiar la plantilla cambia los permisos del agente. Confírmelo.');
      await saveAccessProfile(agent, { template, runtime, area: body.area ? String(body.area).trim().slice(0, 60) : null }, who);
    } else if (body.action === 'owner') {
      const agent = (await listAccessAgents()).find((a) => a.agent === body.agent);
      if (!agent?.proposedOwner || agent.owner) return fail('Ese agente no tiene un dueño por confirmar.', 404);
      if (!confirmed) return needsConfirmation('El dueño responde por las tareas programadas del agente. Confírmelo.');
      await confirmOwner(agent, who);
    } else if (body.action === 'proposal') {
      const proposal = (await listAccessExtras()).proposals.find((p) => p.id === body.id);
      if (!proposal || typeof body.accept !== 'boolean') return fail('Esa propuesta ya no está pendiente.', 404);
      if (body.accept && !confirmed) return needsConfirmation('Aceptar crea un permiso para ese agente. Confírmelo.');
      await decideProposal(proposal, body.accept, who);
    } else if (body.action === 'test') {
      const agent = (await listAccessAgents()).find((a) => a.agent === body.agent);
      if (!agent) return fail('Ese agente no está activo.', 404);
      const rules: AccessRule[] = await listAccessRules();
      return NextResponse.json({ answer: decide(rules, agent, String(body.fn ?? ''), body.company ? String(body.company) : null, body.person ? String(body.person) : agent.owner) }, NO_STORE);
    } else {
      return fail('Acción desconocida.', 400);
    }
    return NextResponse.json({ ok: true }, NO_STORE);
  } catch (error) {
    return failure(error);
  }
}
