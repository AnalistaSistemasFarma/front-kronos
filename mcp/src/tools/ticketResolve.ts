/**
 * kronos_resolve_ticket (WRITE, narrow) — 2026-12-21.
 *
 * Resolves a help-desk case on behalf of the person who writes to the assistant. Approved by the
 * SynerLink administrator for one infrastructure assistant (prod conv 1, msg 58903).
 *
 * Mirrors the resolve action of the help-desk case screen (app/(hub)/process/help-desk/view-ticket)
 * and its API (app/api/help-desk/update_ticket):
 *  - WHO resolves comes from the chat message being answered (conversation_id + message_id, verified by
 *    resolverTurnoProyectos like kronos_create_ticket). That person must be in the help-desk technician
 *    roster (subprocess 1), the same check as checkHelpDeskOperatorAccess.
 *  - The case company must be in the key scope. The case must not be closed already (status 2 or 3).
 *  - Same critical fields as hasValidCriticalFields of the screen: technician assigned, a real category,
 *    subcategory and activity (not the unclassified placeholders) and an assigned priority.
 *    With assignToMe, a case without technician is assigned to the person who resolves (as the operator
 *    does on the screen before resolving).
 *  - Same UPDATE as update_ticket: id_status_case = 2, resolution, end_date = COALESCE(end_date, now).
 *    The resolution text ends with who resolved it and the agent marker ([case] has no resolved_by column).
 *  - Same bell notification as notifyTicketClosed (row in notifications) for the requester, inside the
 *    same transaction.
 *  - After the commit, the same email as the screen's notify-by-email option (contact email of the case,
 *    or the requester email) through the app mail service. A mail failure never undoes the resolution.
 *
 * Enabled per key ONLY: registered when the key's allowedTools lists it and the key has agentCode.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AuditLogger } from '../audit.js';
import type { AuthScope } from '../auth.js';
import { Prisma } from '../db.js';
import { ProyectosRechazo } from '../proyectos/nucleo.js';
import { resolverTurnoProyectos } from '../proyectos/turno.js';
import { executeWrite, type TxClient } from '../write.js';
import { agentTicketMarker, companyInScope, escapeHtml, HELP_DESK_TECHNICIAN_SUBPROCESS_ID, ticketEmailBase } from './ticketCreate.js';

export const TICKET_RESOLVE_TOOL = 'kronos_resolve_ticket';
export const TICKET_RESOLVE_TOOLS = [TICKET_RESOLVE_TOOL] as const;

/** status_case ids (lib/notificationEvents.js TICKET_CLOSED_STATUS_IDS = [2, 3]). */
export const CASE_STATUS_RESOLVED = 2;
export const CASE_STATUS_CANCELLED = 3;
/** Placeholders of an unclassified case (hasValidCriticalFields in the view-ticket screen). */
export const UNCLASSIFIED_CATEGORY_ID = 10;
export const UNCLASSIFIED_SUBCATEGORY_ID = 288;
export const UNCLASSIFIED_ACTIVITY_ID = 230;
export const UNASSIGNED_PRIORITY = 'Sin Asignar';
export const SOLUTION_NOTE_MIN = 10;
export const SOLUTION_NOTE_MAX = 4000;
const EMAIL_LOGO = 'https://farmalogica.com.co/imagenes/logos/logo20.png';
const EMAIL_FROM = 'notificador@gsslatam.com';

export class TicketResolveRejection extends Error {}

export function ticketResolveEnabled(scope: AuthScope): boolean {
  return Boolean(scope.agentCode) && Array.isArray(scope.allowedTools) && scope.allowedTools.includes(TICKET_RESOLVE_TOOL);
}

/** Resolution stored in [case].resolution: the solution note + who resolved it (the marker is never cut). */
export function buildResolutionText(note: string, agentName: string, agentCode: string, personName: string): string {
  const body = note.replace(/\r\n?/g, '\n').trim();
  return `${body}\n\nResuelto por ${personName} con el asistente ${agentName}. ${agentTicketMarker(agentCode)}`;
}

export interface CaseRow {
  id_case: number;
  subject_case: string | null;
  id_status_case: number;
  status: string | null;
  company: number | null;
  company_name: string | null;
  id_technical: number | null;
  priority: string | null;
  email: string | null;
  creation_date: Date | null;
  id_category: number | null;
  id_subcategory: number | null;
  id_activity: number | null;
  activity: string | null;
  department: string | null;
  requester_email: string | null;
}

/** PURE: same conditions as hasValidCriticalFields of the screen (technician checked apart, see assignToMe). */
export function criticalFieldsProblem(c: Pick<CaseRow, 'id_category' | 'id_subcategory' | 'id_activity' | 'priority'>): string | null {
  const missing: string[] = [];
  if (c.id_category == null || Number(c.id_category) === UNCLASSIFIED_CATEGORY_ID) missing.push('Categoría');
  if (c.id_subcategory == null || Number(c.id_subcategory) === UNCLASSIFIED_SUBCATEGORY_ID) missing.push('Subcategoría');
  if (c.id_activity == null || Number(c.id_activity) === UNCLASSIFIED_ACTIVITY_ID) missing.push('Actividad');
  if (!c.priority || c.priority.trim() === '' || c.priority.trim() === UNASSIGNED_PRIORITY) missing.push('Prioridad');
  if (missing.length === 0) return null;
  return `Para resolver el caso primero hay que clasificarlo en la mesa de ayuda (${missing.join(', ')}).`;
}

export const ticketResolveArgs = {
  conversation_id: z.number().int().positive().describe('conversation_id EXACTO del mensaje de la persona que confirmó (cabecera del canal de SynerLink).'),
  message_id: z.number().int().positive().describe('message_id EXACTO de ese mensaje. Quien resuelve es su autor y debe ser técnico de la mesa de ayuda.'),
  ticketId: z.number().int().positive().describe('id_case del caso a resolver.'),
  solutionNote: z
    .string()
    .trim()
    .min(SOLUTION_NOTE_MIN)
    .max(SOLUTION_NOTE_MAX)
    .describe('Descripción de la resolución: qué se hizo y cómo quedó. Clara, para el solicitante (10 a 4000 caracteres).'),
  assignToMe: z
    .boolean()
    .optional()
    .describe('Opcional: si el caso no tiene técnico asignado, asignarlo a la persona que resuelve. Sin esto, un caso sin técnico se rechaza.'),
  notifyRequester: z
    .boolean()
    .optional()
    .describe('Opcional (por defecto true): enviar el correo de resolución al contacto del caso o al solicitante.'),
};

export type TicketResolveArgs = z.infer<z.ZodObject<typeof ticketResolveArgs>>;

export interface ResolverPerson {
  idUser: string;
  name: string;
}

export interface TicketResolveResult {
  status: 'resolved';
  id_case: number;
  subject: string;
  company: { id_company: number; company: string | null };
  previous_status: string | null;
  technician: string | null;
  technician_assigned_now: boolean;
  resolved_by: string;
  end_date: string | null;
  notify_email: string | null;
  bell_notification: boolean;
  activity: string | null;
  department: string | null;
  created_at: string | null;
  resolution: string;
}

/** Everything inside ONE transaction. TicketResolveRejection = business refusal (rollback, nothing persisted). */
export async function resolveTicketInTx(
  tx: TxClient,
  scope: AuthScope,
  person: ResolverPerson,
  agent: { code: string; name: string },
  args: TicketResolveArgs
): Promise<TicketResolveResult> {
  // 1. The person: active and in the help-desk technician roster (checkHelpDeskOperatorAccess).
  const users = await tx.$queryRaw<{ email: string | null; isActive: boolean | number | null; role: string | null }[]>(Prisma.sql`
    SELECT TOP 1 u.email, u.isActive, u.role FROM [user] u WHERE u.id = ${person.idUser}
  `);
  const user = users[0];
  if (!user || user.isActive === false || user.isActive === 0 || user.role === 'supplier') {
    throw new TicketResolveRejection('la persona que escribe no está activa en SynerLink');
  }

  // 2. The case, locked for this transaction (one resolution at a time).
  const cases = await tx.$queryRaw<CaseRow[]>(Prisma.sql`
    SELECT TOP 1 c.id_case, c.subject_case, c.id_status_case, sc.status, c.company, co.company AS company_name,
           TRY_CAST(c.id_technical AS INT) AS id_technical, c.priority, c.email, c.creation_date,
           cc.id_category, cc.id_subcategory, cc.id_activity, a.activity, d.department,
           COALESCE(ur_direct.email, ur_cu.email) AS requester_email
    FROM [case] c WITH (UPDLOCK, ROWLOCK)
    LEFT JOIN status_case sc ON sc.id_status_case = c.id_status_case
    LEFT JOIN company co ON co.id_company = c.company
    LEFT JOIN category_case cc ON cc.id_case = c.id_case
    LEFT JOIN activity a ON a.id_activity = cc.id_activity
    LEFT JOIN department d ON d.id_department = c.id_department
    LEFT JOIN [user] ur_direct ON CAST(ur_direct.id AS NVARCHAR(255)) = CAST(c.requester AS NVARCHAR(255))
    LEFT JOIN company_user cu_req ON cu_req.id_company_user = TRY_CAST(c.requester AS INT)
    LEFT JOIN [user] ur_cu ON ur_cu.id = cu_req.id_user
    WHERE c.id_case = ${args.ticketId}
    ORDER BY cc.id_category_case DESC
  `);
  const cs = cases[0];
  if (!cs) throw new TicketResolveRejection(`el caso #${args.ticketId} no existe`);
  if (cs.company == null || !companyInScope(scope, Number(cs.company))) throw new TicketResolveRejection(`el caso #${args.ticketId} no está en el alcance de este asistente`);
  const statusId = Number(cs.id_status_case);
  if (statusId === CASE_STATUS_RESOLVED || statusId === CASE_STATUS_CANCELLED) {
    throw new TicketResolveRejection(`el caso #${args.ticketId} ya está ${statusId === CASE_STATUS_CANCELLED ? 'cancelado' : 'resuelto'}; no se cambió`);
  }

  // 3. Operator check: the person's rows in the technician roster (prefer the case company).
  const roster = await tx.$queryRaw<{ id_subprocess_user_company: number; id_company: number }[]>(Prisma.sql`
    SELECT suc.id_subprocess_user_company, cu.id_company
    FROM subprocess_user_company suc
    INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
    WHERE suc.id_subprocess = ${HELP_DESK_TECHNICIAN_SUBPROCESS_ID} AND cu.id_user = ${person.idUser}
    ORDER BY CASE WHEN cu.id_company = ${Number(cs.company)} THEN 0 ELSE 1 END, suc.id_subprocess_user_company
  `);
  if (roster.length === 0) {
    throw new TicketResolveRejection('la persona que escribe no es técnico de la mesa de ayuda; solo un técnico puede resolver casos');
  }

  // 4. Critical fields (hasValidCriticalFields).
  const problem = criticalFieldsProblem(cs);
  if (problem) throw new TicketResolveRejection(problem);
  let technicianId = cs.id_technical != null && Number(cs.id_technical) > 0 ? Number(cs.id_technical) : null;
  let assignedNow = false;
  if (technicianId == null) {
    if (!args.assignToMe) {
      throw new TicketResolveRejection(
        'el caso no tiene técnico asignado. Pregúntele a la persona si lo asume ella y vuelva a llamar con assignToMe=true, o asígnelo en la mesa de ayuda'
      );
    }
    technicianId = Number(roster[0]!.id_subprocess_user_company);
    assignedNow = true;
  }

  // 5. Same UPDATE as update_ticket for status 2 (only while still open).
  const resolution = buildResolutionText(args.solutionNote, agent.name, agent.code, person.name);
  const updated = await tx.$queryRaw<{ end_date: Date | null }[]>(Prisma.sql`
    UPDATE [case]
    SET id_status_case = ${CASE_STATUS_RESOLVED},
        resolution = ${resolution},
        id_technical = ${technicianId},
        end_date = COALESCE(end_date, SYSDATETIME())
    OUTPUT INSERTED.end_date
    WHERE id_case = ${args.ticketId} AND id_status_case NOT IN (${CASE_STATUS_RESOLVED}, ${CASE_STATUS_CANCELLED})
  `);
  if (updated.length !== 1) throw new Error('no se pudo actualizar el caso');

  // 6. Bell notification for the requester (notifyTicketClosed: same title, body and url).
  const subject = String(cs.subject_case ?? '');
  const bellEmail = cs.requester_email?.trim().toLowerCase() || null;
  if (bellEmail) {
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO notifications (email, title, body, url)
      VALUES (${bellEmail}, ${'Ticket resuelto · Mesa de ayuda'}, ${`#${args.ticketId} — ${subject || 'Sin asunto'} (resuelto)`},
              ${`/process/help-desk/view-ticket?id=${args.ticketId}`})
    `);
  }

  // 7. Technician name for the answer.
  const tech = await tx.$queryRaw<{ name: string | null }[]>(Prisma.sql`
    SELECT TOP 1 u.name FROM subprocess_user_company suc
    INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
    INNER JOIN [user] u ON u.id = cu.id_user
    WHERE suc.id_subprocess_user_company = ${technicianId}
  `);

  const contact = cs.email?.trim() || null;
  return {
    status: 'resolved',
    id_case: Number(cs.id_case),
    subject,
    company: { id_company: Number(cs.company), company: cs.company_name },
    previous_status: cs.status,
    technician: tech[0]?.name ?? null,
    technician_assigned_now: assignedNow,
    resolved_by: person.name,
    end_date: updated[0]?.end_date ? new Date(updated[0].end_date).toISOString() : null,
    notify_email: contact || cs.requester_email?.trim() || null,
    bell_notification: Boolean(bellEmail),
    activity: cs.activity,
    department: cs.department,
    created_at: cs.creation_date ? new Date(cs.creation_date).toISOString() : null,
    resolution,
  };
}

/** PURE: the resolution email (same content as sendEmailNotification of the view-ticket screen). */
export function buildResolutionEmail(r: TicketResolveResult) {
  const createdAt = r.created_at ? r.created_at.slice(0, 10) : 'N/A';
  return {
    userEmail: String(r.notify_email ?? ''),
    title: `Actualización del Caso #${r.id_case} - ${r.subject}`,
    table: [
      {
        'ID del Caso': r.id_case,
        'Asunto': r.subject,
        'Articulo': r.activity ?? '',
        'Departamento': r.department ?? '',
        'Empresa': r.company.company ?? '',
        'Fecha de Creación': createdAt,
      },
      { 'Resolución': r.resolution },
    ],
    outro: `<p>Este es un mensaje automático del sistema de Mesa de Ayuda. El caso #${r.id_case} ha sido resuelto por ${escapeHtml(
      r.resolved_by
    )}. Si tiene alguna pregunta, por favor contacte al administrador del sistema.</p>`,
    logoUrl: EMAIL_LOGO,
    from: `GSS LATAM <${EMAIL_FROM}>`,
    fromEmail: EMAIL_FROM,
    sender: EMAIL_FROM,
    mailFrom: EMAIL_FROM,
  };
}

export async function sendResolutionEmail(
  r: TicketResolveResult,
  deps: { base?: string | null; fetchImpl?: typeof fetch } = {}
): Promise<{ sent: boolean; reason?: string; status?: number }> {
  const base = deps.base === undefined ? ticketEmailBase() : deps.base;
  if (!base) return { sent: false, reason: 'servicio de correo no configurado en este servidor' };
  if (!r.notify_email) return { sent: false, reason: 'el caso no tiene correo de contacto ni del solicitante' };
  try {
    const res = await (deps.fetchImpl ?? fetch)(`${base}/sapsend/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildResolutionEmail(r)),
      signal: AbortSignal.timeout(20_000),
    });
    await res.text().catch(() => '');
    return res.status >= 200 && res.status < 300 ? { sent: true, status: res.status } : { sent: false, status: res.status, reason: 'el servicio de correo rechazó el envío' };
  } catch (err) {
    return { sent: false, reason: `fallo al invocar el servicio de correo (${(err as Error).message})` };
  }
}

interface Ctx {
  scope: AuthScope;
  audit: AuditLogger;
}

export interface TicketResolveDeps {
  resolveTurn?: typeof resolverTurnoProyectos;
  runInTx?: <T>(fn: (tx: TxClient) => Promise<T>) => Promise<T>;
  notify?: typeof sendResolutionEmail;
}

/** Resolves the person from the message, resolves the case and sends the email. Throws TicketResolveRejection. */
export async function resolveTicket(scope: AuthScope, args: TicketResolveArgs, deps: TicketResolveDeps = {}) {
  if (!ticketResolveEnabled(scope)) throw new TicketResolveRejection('herramienta no habilitada para esta llave');
  let turn: Awaited<ReturnType<typeof resolverTurnoProyectos>>;
  try {
    turn = await (deps.resolveTurn ?? resolverTurnoProyectos)(scope, args.conversation_id, args.message_id);
  } catch (err) {
    if (err instanceof ProyectosRechazo) throw new TicketResolveRejection(err.message);
    throw err;
  }
  const agent = { code: String(turn.agente.code ?? scope.agentCode).toLowerCase(), name: String(turn.agente.display_name ?? scope.agentCode) };
  const person: ResolverPerson = { idUser: turn.concesion.idUser, name: turn.concesion.persona };
  const result = await (deps.runInTx ?? executeWrite)((tx) => resolveTicketInTx(tx, scope, person, agent, args));
  const email = args.notifyRequester === false ? { sent: false, reason: 'no solicitado' } : await (deps.notify ?? sendResolutionEmail)(result);
  return { result, email };
}

export function registerTicketResolveTool(server: McpServer, ctx: Ctx): void {
  if (!ticketResolveEnabled(ctx.scope)) return;
  server.tool(
    TICKET_RESOLVE_TOOL,
    'ESCRITURA acotada. RESUELVE un caso de mesa de ayuda (ticket) en SynerLink a nombre de la persona que le escribe, igual que el botón Resolver de la mesa de ayuda: estado Resuelto, descripción de la resolución y fecha de cierre; aviso en la campana al solicitante y correo de resolución al contacto del caso. Quien resuelve se deduce del mensaje (conversation_id + message_id) y debe ser técnico de la mesa de ayuda. El caso debe estar en el alcance, abierto y clasificado (categoría, subcategoría, actividad y prioridad); si no tiene técnico, solo con assignToMe=true se asigna a quien resuelve. solutionNote es obligatoria: explique qué se hizo y cómo quedó, en lenguaje claro para el solicitante. Úsela SOLO después de mostrar el resumen y recibir un sí explícito; nunca por iniciativa propia; una llamada por caso.',
    ticketResolveArgs,
    async (args) => {
      const base = {
        ts: new Date().toISOString(),
        agent: ctx.scope.agent,
        role: ctx.scope.role,
        companyIds: ctx.scope.companyIds,
        tool: TICKET_RESOLVE_TOOL,
        params: {
          conversation_id: args.conversation_id,
          message_id: args.message_id,
          ticketId: args.ticketId,
          assignToMe: Boolean(args.assignToMe),
          notifyRequester: args.notifyRequester !== false,
          noteLength: args.solutionNote.length,
        },
      };
      try {
        const { result, email } = await resolveTicket(ctx.scope, args);
        const caseRef = { id_case: result.id_case };
        await ctx.audit.log({ ...base, outcome: 'ok', rows: 1, ...caseRef });
        return { content: [{ type: 'text' as const, text: JSON.stringify({ ...result, resolution_email: email }, null, 2) }] };
      } catch (err) {
        const rejected = err instanceof TicketResolveRejection;
        await ctx.audit.log({ ...base, outcome: rejected ? 'denied' : 'error', error: (err as Error).message });
        return {
          isError: true,
          content: [{ type: 'text' as const, text: rejected ? `Rechazado: ${(err as Error).message}` : `Error: no se pudo resolver el caso (${(err as Error).message})` }],
        };
      }
    }
  );
}
