/**
 * kronos_create_ticket (WRITE, narrow) — 2026-12-16.
 *
 * Creates a help-desk case on behalf of the person who writes to the assistant. Approved by the
 * SynerLink administrator for one infrastructure assistant (prod conv 1, msgs 56245 and 56249).
 *
 * Rules:
 *  - WHO asks comes from the chat message being answered (conversation_id + message_id, verified by
 *    resolverTurnoProyectos exactly like the project and dashboard tools). Never from an email or a
 *    name the model types. The person is the requester of the case.
 *  - The company must be in the key scope AND the person must belong to it (company_user).
 *  - Same data rules as the help-desk form (/process/help-desk/create-ticket): type, priority, site,
 *    subject (100), category, subcategory, activity, department and description (1000) are required;
 *    the technician is optional. The classification check mirrors validarClasificacion in
 *    lib/correo/ticketKronos.ts (subcategory of the category, activity of the subcategory, department
 *    exists, technician in the help-desk roster = subprocess 1).
 *  - Same INSERT as app/api/help-desk/create_ticket ([case] + category_case, status 1 = open) in ONE
 *    transaction, plus the contact email like lib/correo/ticketKronos.ts crearCaso.
 *  - Daily cap per person (cases created by this tool today) and duplicate guard (same requester and
 *    same subject within DUPLICATE_WINDOW_MINUTES), both under a per-person application lock.
 *  - After the commit, a confirmation email to the requester through the app mail service
 *    (API_EMAIL -> {base}/sapsend/sendMessage, same contract as lib/email/sendServerMessage.ts).
 *    A mail failure never undoes the case.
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

export const TICKET_CREATE_TOOL = 'kronos_create_ticket';
export const TICKET_CREATE_TOOLS = [TICKET_CREATE_TOOL] as const;

/** Same options as the help-desk form and lib/correo/ticket.ts. */
export const TICKET_TYPES = ['Incidente', 'Solicitud'] as const;
export const TICKET_PRIORITIES = ['Baja', 'Media', 'Alta'] as const;
export const TICKET_SITES = ['Administrativa', 'Planta', 'Celta'] as const;
/** Form limits (maxLength of the subject and description inputs). */
export const TICKET_SUBJECT_MAX = 100;
export const TICKET_DESCRIPTION_MAX = 1000;
/** Help-desk technician roster (lib/help-desk/technicians.ts HELP_DESK_TECHNICIAN_SUBPROCESS_ID). */
export const HELP_DESK_TECHNICIAN_SUBPROCESS_ID = 1;
export const TICKET_DAILY_LIMIT = 30;
export const DUPLICATE_WINDOW_MINUTES = 10;
const EMAIL_LOGO = 'https://farmalogica.com.co/imagenes/logos/logo20.png';
const EMAIL_FROM = 'notificador@gsslatam.com';

export class TicketRejection extends Error {}

export function ticketCreateEnabled(scope: AuthScope): boolean {
  return Boolean(scope.agentCode) && Array.isArray(scope.allowedTools) && scope.allowedTools.includes(TICKET_CREATE_TOOL);
}

export function companyInScope(scope: AuthScope, companyId: number): boolean {
  return Boolean(scope.allCompanies) || (scope.companyIds ?? []).includes(companyId);
}

/** Marker appended to the description: identifies cases created by this tool (daily cap). */
export function agentTicketMarker(agentCode: string): string {
  return `[agente:${agentCode.trim().toLowerCase()}]`;
}

export function normalizeSubject(subject: string): string {
  return subject.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Person's description + who registered it (the marker is never cut). */
export function buildTicketDescription(description: string, agentName: string, agentCode: string, personName: string): string {
  const body = description.replace(/\r\n?/g, '\n').trim();
  return `${body}\n\nRegistrado por el asistente ${agentName} a pedido de ${personName}. ${agentTicketMarker(agentCode)}`;
}

export interface ClassificationCounts {
  category: number;
  sub: number;
  act: number;
  dep: number;
}

/** PURE: same messages as validarClasificacion (lib/correo/ticketKronos.ts), plus the category itself. */
export function classificationProblem(c: ClassificationCounts | undefined): string | null {
  if (!c?.category) return 'La categoría no existe.';
  if (!c.sub) return 'La subcategoría no pertenece a la categoría elegida.';
  if (!c.act) return 'La actividad no pertenece a la subcategoría elegida.';
  if (!c.dep) return 'El departamento no existe.';
  return null;
}

export const ticketCreateArgs = {
  conversation_id: z.number().int().positive().describe('conversation_id EXACTO del mensaje de la persona que confirmó (cabecera del canal de SynerLink).'),
  message_id: z.number().int().positive().describe('message_id EXACTO de ese mensaje. El caso queda a nombre de su autor (solicitante).'),
  companyId: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('id_company de la empresa solicitante. Si se omite y la persona tiene una sola empresa en el alcance, se usa esa; si tiene varias, la respuesta trae la lista para preguntar.'),
  requestType: z.enum(TICKET_TYPES).describe('Tipo: Incidente o Solicitud.'),
  priority: z.enum(TICKET_PRIORITIES).describe('Prioridad: Baja, Media o Alta.'),
  site: z.enum(TICKET_SITES).describe('Sitio: Administrativa, Planta o Celta.'),
  subject: z.string().trim().min(3).max(TICKET_SUBJECT_MAX).describe('Asunto claro y conciso (máximo 100 caracteres).'),
  description: z.string().trim().min(10).max(TICKET_DESCRIPTION_MAX).describe('Descripción detallada del problema o solicitud (máximo 1000 caracteres).'),
  categoryId: z.number().int().positive().describe('id_category (kronos_list_categories).'),
  subcategoryId: z.number().int().positive().describe('id_subcategory de esa categoría (kronos_list_categories).'),
  activityId: z.number().int().positive().describe('id_activity de esa subcategoría (kronos_list_activities).'),
  departmentId: z.number().int().positive().describe('id_department (kronos_list_departments).'),
  technicianEmail: z
    .string()
    .trim()
    .email()
    .optional()
    .describe('Opcional: correo del técnico de la mesa de ayuda a asignar. Sin él, el caso queda "Sin asignar".'),
};

export type TicketCreateArgs = z.infer<z.ZodObject<typeof ticketCreateArgs>>;

export interface TicketPerson {
  idUser: string;
  name: string;
}

export type TicketCreateResult =
  | {
      status: 'created';
      id_case: number;
      company: { id_company: number; company: string };
      requester: { name: string; email: string | null };
      subject: string;
      requestType: string;
      priority: string;
      site: string;
      category: string | null;
      subcategory: string | null;
      activity: string | null;
      department: string | null;
      technician: string | null;
      created_at: string | null;
    }
  | { status: 'choose_company'; companies: { companyId: number; company: string }[]; next_step: string };

/** Everything inside ONE transaction. TicketRejection = business refusal (rollback, nothing persisted). */
export async function createTicketInTx(
  tx: TxClient,
  scope: AuthScope,
  person: TicketPerson,
  agent: { code: string; name: string },
  args: TicketCreateArgs
): Promise<TicketCreateResult> {
  // 1. One creation at a time per person: the cap and the duplicate guard cannot race.
  const lock = await tx.$queryRaw<{ r: number }[]>(Prisma.sql`
    DECLARE @r INT;
    EXEC @r = sp_getapplock @Resource = ${`kronos_create_ticket:${person.idUser}`}, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 5000;
    SELECT @r AS r;
  `);
  if (!lock[0] || Number(lock[0].r) < 0) throw new TicketRejection('hay otra creación de caso en curso para esta persona; intente de nuevo en unos segundos');

  // 2. The person.
  const users = await tx.$queryRaw<{ email: string | null; isActive: boolean | number | null; role: string | null }[]>(Prisma.sql`
    SELECT TOP 1 u.email, u.isActive, u.role FROM [user] u WHERE u.id = ${person.idUser}
  `);
  const user = users[0];
  if (!user || user.isActive === false || user.isActive === 0 || user.role === 'supplier') {
    throw new TicketRejection('la persona que escribe no está activa en SynerLink');
  }

  // 3. Companies of the person inside the key scope.
  const scopeClause = scope.allCompanies
    ? Prisma.empty
    : (scope.companyIds ?? []).length > 0
      ? Prisma.sql`AND cu.id_company IN (${Prisma.join(scope.companyIds)})`
      : Prisma.sql`AND 1 = 0`;
  const memberships = await tx.$queryRaw<{ id_company_user: number; id_company: number; company: string }[]>(Prisma.sql`
    SELECT cu.id_company_user, cu.id_company, c.company
    FROM company_user cu
    INNER JOIN company c ON c.id_company = cu.id_company
    WHERE cu.id_user = ${person.idUser} ${scopeClause}
    ORDER BY c.company, cu.id_company_user
  `);
  const companies = [...new Map(memberships.map((m) => [Number(m.id_company), { companyId: Number(m.id_company), company: m.company }])).values()];
  if (companies.length === 0) throw new TicketRejection('la persona no pertenece a ninguna empresa del alcance de este asistente');
  let companyId = args.companyId;
  if (companyId === undefined) {
    if (companies.length > 1) {
      return {
        status: 'choose_company',
        companies,
        next_step: 'Pregúntele a la persona para cuál empresa es el caso y vuelva a llamar con companyId.',
      };
    }
    companyId = companies[0]!.companyId;
  }
  if (!companyInScope(scope, companyId)) throw new TicketRejection('empresa fuera del alcance de la llave');
  const membership = memberships.find((m) => Number(m.id_company) === companyId);
  if (!membership) throw new TicketRejection('la persona no pertenece a esa empresa; elija una de sus empresas');
  const requesterIds = memberships.map((m) => Number(m.id_company_user));
  // Every company_user of the person (any company) for the cap and the duplicate guard.
  const allRequesterRows = await tx.$queryRaw<{ id_company_user: number }[]>(Prisma.sql`
    SELECT cu.id_company_user FROM company_user cu WHERE cu.id_user = ${person.idUser}
  `);
  const personRequesterIds = [...new Set([...requesterIds, ...allRequesterRows.map((r) => Number(r.id_company_user))])];

  // 4. Classification (mirror of validarClasificacion).
  const counts = await tx.$queryRaw<ClassificationCounts[]>(Prisma.sql`
    SELECT
      (SELECT COUNT(1) FROM category WHERE id_category = ${args.categoryId}) AS category,
      (SELECT COUNT(1) FROM subcategory WHERE id_subcategory = ${args.subcategoryId} AND id_category = ${args.categoryId}) AS sub,
      (SELECT COUNT(1) FROM activity WHERE id_activity = ${args.activityId} AND id_subcategory = ${args.subcategoryId}) AS act,
      (SELECT COUNT(1) FROM department WHERE id_department = ${args.departmentId}) AS dep
  `);
  const c0 = counts[0];
  const problem = classificationProblem(c0 && { category: Number(c0.category), sub: Number(c0.sub), act: Number(c0.act), dep: Number(c0.dep) });
  if (problem) throw new TicketRejection(problem);

  // 5. Optional technician: must be in the help-desk roster (prefer the row of the case company).
  let technicianId: number | null = null;
  let technicianName: string | null = null;
  if (args.technicianEmail) {
    const techs = await tx.$queryRaw<{ id_subprocess_user_company: number; name: string | null }[]>(Prisma.sql`
      SELECT TOP 1 suc.id_subprocess_user_company, u.name
      FROM subprocess_user_company suc
      INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
      INNER JOIN [user] u ON u.id = cu.id_user
      WHERE suc.id_subprocess = ${HELP_DESK_TECHNICIAN_SUBPROCESS_ID}
        AND LOWER(LTRIM(RTRIM(u.email))) = ${args.technicianEmail.trim().toLowerCase()}
      ORDER BY CASE WHEN cu.id_company = ${companyId} THEN 0 ELSE 1 END, suc.id_subprocess_user_company
    `);
    if (!techs[0]) throw new TicketRejection('El técnico elegido no es de la mesa de ayuda.');
    technicianId = Number(techs[0].id_subprocess_user_company);
    technicianName = techs[0].name;
  }

  // 6. Daily cap: cases this tool created today for the person (marker in the description).
  const marker = `%${agentTicketMarker(agent.code).replace(/\[/g, '[[]')}%`;
  const today = await tx.$queryRaw<{ n: number }[]>(Prisma.sql`
    SELECT COUNT(1) AS n FROM [case] cs
    WHERE cs.requester IN (${Prisma.join(personRequesterIds)})
      AND cs.creation_date >= CAST(CAST(SYSDATETIME() AS DATE) AS DATETIME2)
      AND cs.[description] LIKE ${marker}
  `);
  if (Number(today[0]?.n ?? 0) >= TICKET_DAILY_LIMIT) {
    throw new TicketRejection(`la persona ya llegó al tope de ${TICKET_DAILY_LIMIT} casos creados por el asistente hoy`);
  }

  // 7. Duplicate guard: same requester and same subject within the window (any channel).
  const subject = args.subject.replace(/\s+/g, ' ').trim();
  const dup = await tx.$queryRaw<{ id_case: number }[]>(Prisma.sql`
    SELECT TOP 1 cs.id_case FROM [case] cs
    WHERE cs.requester IN (${Prisma.join(personRequesterIds)})
      AND cs.creation_date >= DATEADD(MINUTE, ${-DUPLICATE_WINDOW_MINUTES}, SYSDATETIME())
      AND LOWER(LTRIM(RTRIM(cs.subject_case))) = ${normalizeSubject(subject)}
    ORDER BY cs.id_case DESC
  `);
  if (dup[0]) {
    throw new TicketRejection(
      `ya existe el caso #${dup[0].id_case} con el mismo asunto para esta persona, creado hace menos de ${DUPLICATE_WINDOW_MINUTES} minutos; no se creó otro`
    );
  }

  // 8. Same INSERT as app/api/help-desk/create_ticket (+ contact email like crearCaso), status 1 = open.
  const description = buildTicketDescription(args.description, agent.name, agent.code, person.name);
  const inserted = await tx.$queryRaw<{ id_case: number; creation_date: Date | null }[]>(Prisma.sql`
    INSERT INTO [case] ([description], subject_case, creation_date, id_technical, requester, place, id_department, case_type, [priority], company, id_status_case, email)
    OUTPUT INSERTED.id_case, INSERTED.creation_date
    VALUES (${description}, ${subject}, SYSDATETIME(), ${technicianId}, ${Number(membership.id_company_user)}, ${args.site}, ${args.departmentId},
            ${args.requestType}, ${args.priority}, ${companyId}, 1, ${user.email ?? null})
  `);
  const row = inserted[0];
  if (!row) throw new Error('no se pudo crear el caso');
  const idCase = Number(row.id_case);
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO category_case (id_case, id_category, id_subcategory, id_activity)
    VALUES (${idCase}, ${args.categoryId}, ${args.subcategoryId}, ${args.activityId})
  `);

  // 9. Names for the answer and the email.
  const names = await tx.$queryRaw<{ category: string | null; subcategory: string | null; activity: string | null; department: string | null }[]>(Prisma.sql`
    SELECT
      (SELECT TOP 1 category FROM category WHERE id_category = ${args.categoryId}) AS category,
      (SELECT TOP 1 subcategory FROM subcategory WHERE id_subcategory = ${args.subcategoryId}) AS subcategory,
      (SELECT TOP 1 activity FROM activity WHERE id_activity = ${args.activityId}) AS activity,
      (SELECT TOP 1 department FROM department WHERE id_department = ${args.departmentId}) AS department
  `);
  const n = names[0];
  return {
    status: 'created',
    id_case: idCase,
    company: { id_company: companyId, company: membership.company },
    requester: { name: person.name, email: user.email ?? null },
    subject,
    requestType: args.requestType,
    priority: args.priority,
    site: args.site,
    category: n?.category ?? null,
    subcategory: n?.subcategory ?? null,
    activity: n?.activity ?? null,
    department: n?.department ?? null,
    technician: technicianName,
    created_at: row.creation_date ? new Date(row.creation_date).toISOString() : null,
  };
}

/** Mail service base URL: TICKET_NOTIFY_API_EMAIL (serve.mjs copies the app API_EMAIL) or KRONOS_MCP_API_EMAIL. */
export function ticketEmailBase(env: NodeJS.ProcessEnv = process.env): string | null {
  const base = String(env.TICKET_NOTIFY_API_EMAIL ?? env.KRONOS_MCP_API_EMAIL ?? '').trim().replace(/\/+$/, '');
  return /^https?:\/\/\S+$/i.test(base) ? base : null;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** PURE: the confirmation email (same contract as lib/email/sendServerMessage.ts). */
export function buildConfirmationEmail(r: Extract<TicketCreateResult, { status: 'created' }>, agentName: string) {
  const createdAt = r.created_at ? r.created_at.slice(0, 10) : 'N/A';
  return {
    userEmail: String(r.requester.email ?? ''),
    title: `Caso #${r.id_case} registrado - ${r.subject}`,
    table: [
      {
        'ID del Caso': r.id_case,
        'Asunto': r.subject,
        'Tipo': r.requestType,
        'Prioridad': r.priority,
        'Categoría': r.category ?? '',
        'Subcategoría': r.subcategory ?? '',
        'Actividad': r.activity ?? '',
        'Departamento': r.department ?? '',
        'Empresa': r.company.company,
        'Fecha de Creación': createdAt,
      },
    ],
    outro: `<p>Este es un mensaje automático del sistema de Mesa de Ayuda. Su caso #${r.id_case} quedó registrado a su pedido por el asistente ${escapeHtml(
      agentName
    )}. La mesa de ayuda lo atenderá y le avisará por este medio.</p>`,
    logoUrl: EMAIL_LOGO,
    from: `GSS LATAM <${EMAIL_FROM}>`,
    fromEmail: EMAIL_FROM,
    sender: EMAIL_FROM,
    mailFrom: EMAIL_FROM,
  };
}

export async function sendConfirmationEmail(
  r: Extract<TicketCreateResult, { status: 'created' }>,
  agentName: string,
  deps: { base?: string | null; fetchImpl?: typeof fetch } = {}
): Promise<{ sent: boolean; reason?: string; status?: number }> {
  const base = deps.base === undefined ? ticketEmailBase() : deps.base;
  if (!base) return { sent: false, reason: 'servicio de correo no configurado en este servidor' };
  if (!r.requester.email) return { sent: false, reason: 'la persona no tiene correo registrado' };
  try {
    const res = await (deps.fetchImpl ?? fetch)(`${base}/sapsend/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildConfirmationEmail(r, agentName)),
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

export interface TicketDeps {
  resolveTurn?: typeof resolverTurnoProyectos;
  runInTx?: <T>(fn: (tx: TxClient) => Promise<T>) => Promise<T>;
  notify?: typeof sendConfirmationEmail;
}

/** Resolves the person from the message, writes the case and sends the confirmation. Throws TicketRejection. */
export async function createTicket(scope: AuthScope, args: TicketCreateArgs, deps: TicketDeps = {}) {
  if (!ticketCreateEnabled(scope)) throw new TicketRejection('herramienta no habilitada para esta llave');
  if (args.companyId !== undefined && !companyInScope(scope, args.companyId)) throw new TicketRejection('empresa fuera del alcance de la llave');
  let turn: Awaited<ReturnType<typeof resolverTurnoProyectos>>;
  try {
    turn = await (deps.resolveTurn ?? resolverTurnoProyectos)(scope, args.conversation_id, args.message_id);
  } catch (err) {
    if (err instanceof ProyectosRechazo) throw new TicketRejection(err.message);
    throw err;
  }
  const agent = { code: String(turn.agente.code ?? scope.agentCode).toLowerCase(), name: String(turn.agente.display_name ?? scope.agentCode) };
  const person: TicketPerson = { idUser: turn.concesion.idUser, name: turn.concesion.persona };
  const result = await (deps.runInTx ?? executeWrite)((tx) => createTicketInTx(tx, scope, person, agent, args));
  if (result.status !== 'created') return { result, email: null };
  const email = await (deps.notify ?? sendConfirmationEmail)(result, agent.name);
  return { result, email };
}

export function registerTicketCreateTool(server: McpServer, ctx: Ctx): void {
  if (!ticketCreateEnabled(ctx.scope)) return;
  server.tool(
    TICKET_CREATE_TOOL,
    'ESCRITURA acotada. Crea un CASO DE MESA DE AYUDA (ticket) en SynerLink a nombre de la persona que le escribe, con las mismas reglas del formulario de la mesa de ayuda: tipo, prioridad, sitio, asunto (100), categoría, subcategoría, actividad, departamento y descripción (1000) obligatorios; técnico opcional (del equipo de la mesa). La persona se deduce del mensaje (conversation_id + message_id), nunca de un correo o nombre del texto; queda como solicitante. La empresa debe ser de la persona y del alcance de la llave. Rechaza un asunto repetido de la misma persona en menos de 10 minutos y más de 30 casos por persona al día. Envía a la persona el correo de confirmación. Úsela SOLO después de mostrar el resumen y recibir un sí explícito; nunca por iniciativa propia; una llamada por caso.',
    ticketCreateArgs,
    async (args) => {
      const base = {
        ts: new Date().toISOString(),
        agent: ctx.scope.agent,
        role: ctx.scope.role,
        companyIds: ctx.scope.companyIds,
        tool: TICKET_CREATE_TOOL,
        params: {
          conversation_id: args.conversation_id,
          message_id: args.message_id,
          companyId: args.companyId ?? null,
          requestType: args.requestType,
          priority: args.priority,
          categoryId: args.categoryId,
          subcategoryId: args.subcategoryId,
          activityId: args.activityId,
          departmentId: args.departmentId,
          technician: Boolean(args.technicianEmail),
          subjectLength: args.subject.length,
        },
      };
      try {
        const { result, email } = await createTicket(ctx.scope, args);
        const created = result.status === 'created';
        await ctx.audit.log({ ...base, outcome: 'ok', rows: created ? 1 : 0, ...(created ? { id_case: result.id_case } : {}) });
        return { content: [{ type: 'text' as const, text: JSON.stringify(created ? { ...result, confirmation_email: email } : result, null, 2) }] };
      } catch (err) {
        const rejected = err instanceof TicketRejection;
        await ctx.audit.log({ ...base, outcome: rejected ? 'denied' : 'error', error: (err as Error).message });
        return {
          isError: true,
          content: [{ type: 'text' as const, text: rejected ? `Rechazado: ${(err as Error).message}` : `Error: no se pudo crear el caso (${(err as Error).message})` }],
        };
      }
    }
  );
}
