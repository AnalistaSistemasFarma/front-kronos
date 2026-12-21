/**
 * proyecto_actualizar and proyecto_miembros (2026-12-17): an agent ADMINISTERS a SynerLink project on
 * behalf of the person who writes to it, with a preview and the person's confirmation. Rules, identity and
 * audit: src/proyectos/admin.ts.
 *
 * KEYS. Default grant like the dashboard tools (withDefaultProjectAdminTools in src/auth.ts): every key with
 * an agentCode gets both tools; the apply permission (proyecto_aplicar_cambios) only when the client may
 * write. MCP_PROJECT_ADMIN_TOOLS_DEFAULT=off turns the default off. A key without the apply permission only
 * previews. Historic unrestricted file keys follow the default switch.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AuditLogger } from '../audit.js';
import {
  PROJECT_APPLY_PERMISSION,
  PROJECT_MEMBERS_TOOL,
  PROJECT_UPDATE_TOOL,
  projectAdminToolsDefaultOn,
  type AuthScope,
} from '../auth.js';
import { executeWrite } from '../write.js';
import { codigoAgente, hoyBogota, ProyectosRechazo } from '../proyectos/nucleo.js';
import {
  accessRejection,
  anyOwnerAtCap,
  approvalCardBlock,
  confirmationCode,
  confirmationMarker,
  confirmationText,
  confirmationUsed,
  confirmMaxMinutes,
  describeDiff,
  findUserByEmail,
  healthLabel,
  insertAdminEvent,
  isConfirmationOf,
  loadProject,
  OWNER_CAP_REOPEN_ERROR,
  planMemberChange,
  planProjectUpdate,
  progressDirectOn,
  PROJECT_PRIORITIES,
  PROJECT_STATUSES,
  ProjectAdminRejection,
  resolveAdminTurn,
  writeMemberChange,
  writeProjectUpdate,
  type Actor,
  type AdminDb,
  type AdminTurn,
  type Check,
  type FieldDiff,
  type MemberAction,
  type MemberPlan,
  type ProjectSnapshot,
  type ProjectUpdateInput,
  type ProjectUpdatePlan,
} from '../proyectos/admin.js';

export const PROJECT_ADMIN_TOOLS = [PROJECT_UPDATE_TOOL, PROJECT_MEMBERS_TOOL] as const;

/** Is the tool registered for this key? Restricted keys: listed + agentCode. Unrestricted file keys: default switch + agent. */
export function projectAdminToolEnabled(scope: AuthScope, tool: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (scope.allowedTools) return scope.allowedTools.includes(tool) && Boolean(scope.agentCode);
  return projectAdminToolsDefaultOn(env) && Boolean(codigoAgente(scope));
}

/** May this key APPLY a confirmed change (not only preview it)? */
export function projectAdminCanApply(scope: AuthScope, env: NodeJS.ProcessEnv = process.env): boolean {
  if (scope.allowedTools) return scope.allowedTools.includes(PROJECT_APPLY_PERMISSION) && Boolean(scope.agentCode);
  return projectAdminToolsDefaultOn(env) && Boolean(codigoAgente(scope));
}

export interface RunDeps {
  /** Runs the unit of work in ONE transaction (default: executeWrite). */
  transaction?: <T>(fn: (db: AdminDb) => Promise<T>) => Promise<T>;
  today?: () => string;
  env?: NodeJS.ProcessEnv;
  isAgentOwner?: (idAgent: number, email: string) => Promise<boolean>;
}

export interface CommonArgs {
  conversation_id: number;
  message_id: number;
  project_id: number;
  confirm?: boolean;
}

export type AdminResult =
  | {
      mode: 'preview';
      project: { id: number; name: string };
      requested_by: string;
      changes: FieldDiff[];
      effects?: Record<string, unknown>;
      can_apply: boolean;
      confirmation_text: string;
      confirmation_valid_minutes: number;
      approval_card: string;
      next_step: string;
    }
  | {
      mode: 'applied';
      project: { id: number; name: string };
      requested_by: string;
      changes: FieldDiff[];
      effects?: Record<string, unknown>;
      direct?: boolean;
      note: string;
    };

/** A rejection after the person and the project are known: audited as admin_denegar outside the rolled-back transaction. */
class DeniedAfterTurn extends ProjectAdminRejection {
  constructor(
    message: string,
    readonly audit: { idProject: number; idUser: string; idAgent: number; detail: string }
  ) {
    super(message);
  }
}

interface Spec<P extends { diff: FieldDiff[]; raw: Record<string, [unknown, unknown]> }> {
  tool: string;
  /** What the confirmation code covers besides the state (the request without ids and confirm). */
  request: Record<string, unknown>;
  plan: (db: AdminDb, s: ProjectSnapshot, a: Actor, today: string) => Promise<Check<P>>;
  /** Extra check right before writing (e.g. the owner cap when reopening). Null = continue. */
  beforeWrite?: (db: AdminDb, s: ProjectSnapshot, p: P) => Promise<string | null>;
  write: (db: AdminDb, s: ProjectSnapshot, a: Actor, p: P) => Promise<void>;
  /** Whether a change may apply without confirmation (progress-only switch). */
  direct?: (p: P) => boolean;
  effects?: (p: P) => Record<string, unknown>;
  title: (s: ProjectSnapshot) => string;
}

/** The state the code covers: what the change reads, so a concurrent edit invalidates the preview. */
function stateOf(s: ProjectSnapshot) {
  return {
    schedule: s.schedule,
    datesSuggested: s.datesSuggested,
    priority: s.priority,
    description: s.description,
    members: s.members.map((m) => [m.id_user, m.role]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  };
}

async function run<P extends { diff: FieldDiff[]; raw: Record<string, [unknown, unknown]> }>(
  scope: AuthScope,
  args: CommonArgs,
  spec: Spec<P>,
  deps: RunDeps
): Promise<AdminResult> {
  const env = deps.env ?? process.env;
  const canApply = projectAdminCanApply(scope, env);
  const confirm = args.confirm === true;
  if (confirm && !canApply) {
    throw new ProjectAdminRejection(
      'Esta llave solo puede mostrar la vista previa: no tiene el permiso de aplicar cambios en proyectos (proyecto_aplicar_cambios). La persona puede hacer el cambio en SynerLink o pedirle a Nicolás Rivera que habilite el permiso.'
    );
  }
  const transaction = deps.transaction ?? ((fn) => executeWrite((tx) => fn(tx)));
  const today = (deps.today ?? (() => hoyBogota()))();
  try {
    return await transaction(async (db) => {
      const turn: AdminTurn = await resolveAdminTurn(scope, args.conversation_id, args.message_id, args.project_id, db);
      const idAgent = Number(turn.agent.id_agent);
      const loaded = await loadProject(db, args.project_id, { ...turn, idAgent }, today, { lock: confirm, isAgentOwner: deps.isAgentOwner });
      const deny = (message: string, why: string): never => {
        throw new DeniedAfterTurn(message, {
          idProject: args.project_id,
          idUser: turn.idUser,
          idAgent,
          detail: `Agente ${turn.agent.code} no pudo aplicar ${spec.tool} a nombre de ${turn.person}: ${why}`,
        });
      };
      const gate = accessRejection(loaded?.snapshot ?? null, loaded?.actor ?? null);
      if (gate) {
        if (!loaded) throw new ProjectAdminRejection(gate);
        deny(gate, gate);
      }
      const { snapshot, actor } = loaded!;
      const planned = await spec.plan(db, snapshot, actor, today);
      if (!planned.ok) {
        if (planned.denied) deny(planned.error, planned.error);
        throw new ProjectAdminRejection(planned.error);
      }
      const plan = planned.value;
      const code = confirmationCode({
        idProject: snapshot.idProject,
        tool: spec.tool,
        request: spec.request,
        idUser: turn.idUser,
        agentCode: String(turn.agent.code).toLowerCase(),
        state: stateOf(snapshot),
      });
      const text = confirmationText(snapshot.idProject, code);
      const minutes = confirmMaxMinutes(env);
      const direct = !confirm && canApply && progressDirectOn(env) && Boolean(spec.direct?.(plan));
      const project = { id: snapshot.idProject, name: snapshot.name };
      const effects = spec.effects?.(plan);
      if (!confirm && !direct) {
        return {
          mode: 'preview',
          project,
          requested_by: turn.person,
          changes: plan.diff,
          ...(effects ? { effects } : {}),
          can_apply: canApply,
          confirmation_text: text,
          confirmation_valid_minutes: minutes,
          approval_card: approvalCardBlock(spec.title(snapshot), describeDiff(plan.diff).slice(0, 900), text),
          next_step: canApply
            ? `Muestre el antes → después y la ApprovalCard (approval_card). Solo si ${turn.person} pulsa «Aplicar cambio» (su mensaje dice exactamente «${text}»), llame de nuevo esta herramienta con los MISMOS parámetros, confirm=true y el message_id de ESE mensaje. Vence en ${minutes} minutos. Nunca aplique por iniciativa propia.`
            : `Esta llave solo previsualiza. Muestre el antes → después y dígale a ${turn.person} que haga el cambio en Proyectos de SynerLink.`,
        };
      }
      if (confirm) {
        if (turn.ageSeconds > minutes * 60) {
          throw new ProjectAdminRejection(`La confirmación tiene más de ${minutes} minutos. Pida una vista previa nueva y que la persona confirme otra vez.`);
        }
        if (!isConfirmationOf(turn.body, text)) {
          throw new ProjectAdminRejection(
            'Ese mensaje no es la confirmación de este cambio: el texto no coincide, los parámetros no son los de la vista previa, la confirmó otra persona o el proyecto cambió después. Pida una vista previa nueva.'
          );
        }
        if (await confirmationUsed(db, snapshot.idProject, turn.idMessage)) {
          throw new ProjectAdminRejection('Esa confirmación ya se usó. Para otro cambio pida una vista previa nueva.');
        }
      }
      const blocked = (await spec.beforeWrite?.(db, snapshot, plan)) ?? null;
      if (blocked) throw new ProjectAdminRejection(blocked);
      await spec.write(db, snapshot, actor, plan);
      const how = direct
        ? `directo, sin confirmación (MCP_PROJECT_ADMIN_PROGRESS_DIRECT) ${confirmationMarker(turn.idMessage)}`
        : `que lo confirmó en SynerLink ${confirmationMarker(turn.idMessage)}`;
      await insertAdminEvent(db, {
        idProject: snapshot.idProject,
        action: 'admin_aplicar',
        detail: `Agente ${turn.agent.code} aplicó ${spec.tool} a nombre de ${turn.person}, ${how}, conversación ${turn.idConversation}: ${describeDiff(plan.diff)}`,
        changes: { ...plan.raw, confirmationMessageId: turn.idMessage, conversationId: turn.idConversation, tool: spec.tool, direct },
        idUser: turn.idUser,
        idAgent,
      });
      return {
        mode: 'applied',
        project,
        requested_by: turn.person,
        changes: plan.diff,
        ...(effects ? { effects } : {}),
        ...(direct ? { direct: true } : {}),
        note: 'Cambio aplicado y registrado en el historial del proyecto. Infórmele a la persona exactamente qué cambió.',
      };
    });
  } catch (err) {
    if (err instanceof DeniedAfterTurn) {
      try {
        await (deps.transaction ?? ((fn) => executeWrite((tx) => fn(tx))))((db) =>
          insertAdminEvent(db, { ...err.audit, action: 'admin_denegar', changes: { tool: spec.tool } })
        );
      } catch (auditErr) {
        console.error('[project-admin] could not audit the denial:', (auditErr as Error).message);
      }
    }
    throw err;
  }
}

/* ───────────────────────────── proyecto_actualizar ───────────────────────────── */

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use AAAA-MM-DD');

export const projectUpdateArgs = {
  conversation_id: z.number().int().positive().describe('conversation_id EXACTO del mensaje que atiende (cabecera del canal de SynerLink o del hilo).'),
  message_id: z
    .number()
    .int()
    .positive()
    .describe('message_id EXACTO. Vista previa: el mensaje que atiende. Con confirm=true: el mensaje de CONFIRMACIÓN de la persona (la respuesta del botón «Aplicar cambio»).'),
  project_id: z.number().int().positive().describe('Id del proyecto (proyectos_listar).'),
  changes: z
    .object({
      start_date: isoDay.optional().describe('Fecha de inicio AAAA-MM-DD.'),
      planned_end_date: isoDay.optional().describe('Fecha de fin planeada AAAA-MM-DD.'),
      actual_end_date: isoDay.nullable().optional().describe('Fecha real de cierre AAAA-MM-DD (null la quita). Al finalizar o cancelar, sin ella queda hoy.'),
      status: z.enum(PROJECT_STATUSES).optional().describe('planned (planeado), in_progress (en curso), on_hold (en pausa), finished (finalizado), cancelled (cancelado).'),
      progress: z.number().int().min(0).max(100).nullable().optional().describe('Avance manual 0-100. null = volver al avance calculado por las tareas.'),
      priority: z.enum([...PROJECT_PRIORITIES, 'none']).nullable().optional().describe('critical, high, medium, low; none o null = sin prioridad.'),
      description: z.string().max(1000).nullable().optional().describe('Descripción corta (una o dos líneas). Solo el dueño.'),
    })
    .strict()
    .describe('Solo los campos que cambian. La salud (al día, en riesgo, atrasado) NO se fija: se calcula de fechas y avance.'),
  confirm: z.boolean().optional().describe('false o ausente = VISTA PREVIA (no escribe nada). true = aplicar, solo con la confirmación de la persona.'),
};

type UpdateArgs = z.infer<z.ZodObject<typeof projectUpdateArgs>>;

export async function runProjectUpdate(scope: AuthScope, args: UpdateArgs, deps: RunDeps = {}): Promise<AdminResult> {
  const input = args.changes as ProjectUpdateInput;
  return run<ProjectUpdatePlan>(scope, args, {
    tool: PROJECT_UPDATE_TOOL,
    request: { project_id: args.project_id, changes: input },
    plan: async (_db, s, a, today) => planProjectUpdate(s, input, a, today),
    beforeWrite: async (db, s, p) => (p.reopening && (await anyOwnerAtCap(db, s.idProject)) ? OWNER_CAP_REOPEN_ERROR : null),
    write: (db, s, a, p) => writeProjectUpdate(db, s.idProject, p, a.idUser),
    direct: (p) => p.progressOnly,
    effects: (p) => ({
      progress: { before: p.progress.before, after: p.progress.after },
      health: { before: healthLabel(p.health.before), after: healthLabel(p.health.after) },
    }),
    title: (s) => `Cambiar el proyecto «${s.name}»`,
  }, deps);
}

/* ───────────────────────────── proyecto_miembros ───────────────────────────── */

export const projectMembersArgs = {
  conversation_id: projectUpdateArgs.conversation_id,
  message_id: projectUpdateArgs.message_id,
  project_id: projectUpdateArgs.project_id,
  action: z.enum(['add', 'remove', 'change_role']).describe('add = agregar miembro; remove = retirar; change_role = cambiar el rol.'),
  member_email: z.string().trim().email().max(320).describe('Correo de la persona que entra, sale o cambia de rol (no el de quien le escribe).'),
  role: z.enum(['editor', 'reader']).optional().describe('editor o reader (lector). add: por defecto editor. change_role: obligatorio. El rol de dueño no se asigna.'),
  confirm: projectUpdateArgs.confirm,
};

type MembersArgs = z.infer<z.ZodObject<typeof projectMembersArgs>>;

export async function runMemberChange(scope: AuthScope, args: MembersArgs, deps: RunDeps = {}): Promise<AdminResult> {
  const email = args.member_email.trim().toLowerCase();
  return run<MemberPlan>(scope, args, {
    tool: PROJECT_MEMBERS_TOOL,
    request: { project_id: args.project_id, action: args.action, member_email: email, role: args.role ?? null },
    plan: async (db, s, a) => planMemberChange(s, a, args.action as MemberAction, await findUserByEmail(db, email), args.role),
    write: (db, s, a, p) => writeMemberChange(db, s.idProject, p.op, a.idUser),
    title: (s) => `Miembros del proyecto «${s.name}»`,
  }, deps);
}

/* ───────────────────────────── Registration ───────────────────────────── */

interface Ctx {
  scope: AuthScope;
  audit: AuditLogger;
  deps?: RunDeps;
}

const DESCRIPTION_COMMON =
  'La persona se deduce del mensaje (conversation_id + message_id del mensaje que atiende, en su chat o en un hilo del proyecto); nunca pase un correo de quien le escribe. Puede exactamente lo que ella puede en la pantalla del proyecto, y usted debe estar designado en el proyecto. PASO 1 (siempre): sin confirm → VISTA PREVIA, no escribe nada; devuelve antes → después, confirmation_text y approval_card. Muestre el resumen y la ApprovalCard. PASO 2: solo si la persona pulsó «Aplicar cambio», llame con los MISMOS parámetros, confirm=true y el message_id de SU respuesta (vence en 30 minutos, un solo uso). Nunca aplique por iniciativa propia ni sin esa confirmación. Si rechaza, repítale el motivo tal cual.';

export function registerProjectAdminTools(server: McpServer, ctx: Ctx): void {
  const audited = async (tool: string, args: Record<string, unknown>, fn: () => Promise<AdminResult>) => {
    const base = {
      ts: new Date().toISOString(),
      agent: ctx.scope.agent,
      role: ctx.scope.role,
      companyIds: ctx.scope.companyIds,
      tool,
      params: {
        ...args,
        ...(typeof (args.changes as { description?: unknown } | undefined)?.description === 'string'
          ? { changes: { ...(args.changes as object), description: `[${String((args.changes as { description: string }).description).length} caracteres]` } }
          : {}),
      },
    };
    try {
      const r = await fn();
      await ctx.audit.log({ ...base, outcome: 'ok', rows: r.mode === 'applied' ? r.changes.length : 0 });
      return { content: [{ type: 'text' as const, text: JSON.stringify(r, null, 2) }] };
    } catch (err) {
      const rejected = err instanceof ProyectosRechazo;
      await ctx.audit.log({ ...base, outcome: rejected ? 'denied' : 'error', error: (err as Error).message });
      return {
        isError: true,
        content: [{ type: 'text' as const, text: rejected ? `Rechazado: ${(err as Error).message}` : `Error: no se pudo procesar el cambio (${(err as Error).message})` }],
      };
    }
  };

  if (projectAdminToolEnabled(ctx.scope, PROJECT_UPDATE_TOOL)) {
    server.tool(
      PROJECT_UPDATE_TOOL,
      `ADMINISTRACIÓN de un proyecto de SynerLink a nombre de la persona que le escribe: fechas (inicio, fin planeado, cierre real), estado, avance manual, prioridad y descripción. Fechas, estado, avance y prioridad: el dueño o un administrador de SynerLink miembro del proyecto; descripción: solo el dueño. La salud se calcula, no se fija. ${DESCRIPTION_COMMON}`,
      projectUpdateArgs,
      async (args) => audited(PROJECT_UPDATE_TOOL, args as Record<string, unknown>, () => runProjectUpdate(ctx.scope, args, ctx.deps))
    );
  }
  if (projectAdminToolEnabled(ctx.scope, PROJECT_MEMBERS_TOOL)) {
    server.tool(
      PROJECT_MEMBERS_TOOL,
      `ADMINISTRACIÓN de los MIEMBROS de un proyecto de SynerLink a nombre de la persona que le escribe: agregar (editor o lector), retirar o cambiar el rol. Agregar y cambiar roles: solo el dueño; retirar: el dueño a cualquiera menos al dueño, y cada persona a sí misma. La persona que entra debe estar activa y tener el permiso Proyectos. ${DESCRIPTION_COMMON}`,
      projectMembersArgs,
      async (args) => audited(PROJECT_MEMBERS_TOOL, args as Record<string, unknown>, () => runMemberChange(ctx.scope, args, ctx.deps))
    );
  }
}
