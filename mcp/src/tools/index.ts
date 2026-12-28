/**
 * Registro de TODAS las tools de solo lectura del MCP de Kronos.
 *
 * Cada tool recibe el alcance (AuthScope) resuelto desde la API key y aplica
 * SIEMPRE el filtro de empresa. No existe ninguna tool de escritura/mutación.
 */
import { assertAgentMayResolve, completeDispatch } from '../agentDispatch.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AuthScope } from '../auth.js';
import { effectiveCompanyFilter, type CompanyFilter } from '../scope.js';
import { getPrisma, Prisma, queryReadOnly } from '../db.js';
import { activeBlockMessage } from '../processBlock.js';
import { executeWrite, type TxClient } from '../write.js';
import { insertAgentStep, recordAgentToolStep, sanitizeForLog } from '../agentLog.js';
import { rerouteConditionalTasks } from '../reroute.js';
import type { AuditLogger } from '../audit.js';
import {
  GraphClient,
  loadGraphConfig,
  requestFolderPath,
  ticketFolderPath,
  type GraphFile,
} from '../graph.js';
import { sanitizeOneDriveName } from '../onedriveName.js';
import { loadTeamsGraphConfig, TeamsGraphClient } from '../teams.js';
import {
  instantiateInitialTasks,
  insertNewRequestNotifications,
  processOwnerEmails,
} from '../workflow.js';
import { registerIaAccessTool } from './iaAccess.js';
import { USUARIOS_TOOLS, registerUsuariosTools } from './usuarios.js';
import { AGENT_MESSAGE_TOOLS, registerAgentMessageTool } from './agentMessage.js';
import { registerSalesOfferSubmitTool, registerSalesOfferTool, SALES_OFFER_TOOLS } from './salesOffer.js';
import { registerTicketCreateTool, TICKET_CREATE_TOOLS } from './ticketCreate.js';
import { CHAT_APPROVAL_TOOLS, registerChatApprovalTool } from './chatApproval.js';
import { registerTicketResolveTool, TICKET_RESOLVE_TOOLS } from './ticketResolve.js';
import { BITACORA_TOOLS, registerBitacoraTools } from './bitacoraProceso.js';
import { CORREO_AGENTE_TOOLS, correoAgenteHabilitado, registerCorreoAgenteTools } from './correoAgente.js';
import { PROYECTOS_TOOLS_LECTURA, PROYECTOS_TOOLS_PROPUESTA, registerProyectosTools } from './proyectos.js';
import { SGC_TOOLS, registerSgcTools } from './sgcDocumentos.js';
import { DASHBOARD_TOOLS, registerDashboardTools } from './dashboards.js';
import { DIRECT_CHAT_TOOLS, registerDirectChatTools } from './directChat.js';
import { registerProjectAdminTools } from './projectAdmin.js';
import { PROJECT_ADMIN_CODES } from '../auth.js';
import {
  gateAuditTag,
  participantRequestSql,
  requestVisibilitySql,
  resolveReadGate,
  restrictedFlowSql,
  REQUESTER_NOT_VISIBLE,
  RESTRICTED_DOCUMENTS,
  RequesterScopeRejection,
  ticketVisibilitySql,
  type ReadGate,
  type TurnArgs,
} from '../requesterScope.js';
import { ATTENDANCE_COMPANY_NAME, ATTENDANCE_TOOLS, registerAttendanceTools } from './attendance.js';

interface ToolContext {
  scope: AuthScope;
  audit: AuditLogger;
  maxPageSize: number;
  defaultPageSize: number;
  /** Read gate resolver (requester-scoped reads, src/requesterScope.ts); injectable for tests. */
  resolveGate?: (scope: AuthScope, args: TurnArgs) => Promise<ReadGate>;
}

/**
 * Optional ids of the chat turn. Required when the key reads on behalf of the person who writes
 * (read scope 'requester'); ignored otherwise.
 */
const TURN_ARGS = {
  conversation_id: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('conversation_id EXACTO del mensaje que está atendiendo (cabecera del canal de SynerLink). Obligatorio si la llave consulta a nombre de la persona que le escribe.'),
  message_id: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('message_id EXACTO del mensaje que está atendiendo. Obligatorio si la llave consulta a nombre de la persona que le escribe.'),
};

/** Requester mode: the person cannot see it (audited as denied, with the person id). */
function notVisible(gate: ReadGate, message: string = REQUESTER_NOT_VISIBLE): never {
  const err = new RequesterScopeRejection(message) as RequesterScopeRejection & { gate?: ReadGate };
  err.gate = gate;
  throw err;
}

/** Requester mode: is the person a participant of a restricted flow request (documents rule)? */
async function restrictedDocumentsState(gate: ReadGate, requestId: number): Promise<{ restricted: boolean; participant: boolean }> {
  if (gate.mode !== 'requester') return { restricted: false, participant: true };
  const rows = await queryReadOnly<{ restricted: number; participant: number }>(Prisma.sql`
    SELECT CASE WHEN ${restrictedFlowSql('rg')} THEN 1 ELSE 0 END AS restricted,
           CASE WHEN ${participantRequestSql('rg', gate.person.idUser)} THEN 1 ELSE 0 END AS participant
    FROM requests_general rg WHERE rg.id = ${requestId}
  `);
  return { restricted: Number(rows[0]?.restricted) === 1, participant: Number(rows[0]?.participant) === 1 };
}

/** Resolves the read gate of a covered tool call (company scope unless the key reads as the requester). */
function gateFor(ctx: ToolContext, args: TurnArgs): Promise<ReadGate> {
  return (ctx.resolveGate ?? resolveReadGate)(ctx.scope, args);
}

/** Campos del usuario que NUNCA se exponen. */
const USER_SAFE_SELECT = {
  id: true,
  name: true,
  email: true,
  isActive: true,
  role: true,
  phone: true,
  identification: true,
  createdAt: true,
  // EXCLUIDOS a propósito: password, emailVerified, accounts (tokens), sessions.
} as const;

function clampLimit(ctx: ToolContext, limit?: number): number {
  if (!limit || limit <= 0) return ctx.defaultPageSize;
  return Math.min(limit, ctx.maxPageSize);
}

function clampOffset(offset?: number): number {
  if (!offset || offset < 0) return 0;
  return offset;
}

/**
 * Cláusula EXISTS: la solicitud `rg` tiene al usuario dado como
 * ENCARGADO/responsable del proceso asignado (bridge
 * process_category_request_general -> user_process_category_request_general).
 */
function requestResponsibleExists(userId: string): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM process_category_request_general pcrg
    INNER JOIN user_process_category_request_general upcrg
      ON upcrg.id_process_category = pcrg.id_process_category
    WHERE pcrg.id_request_general = rg.id AND upcrg.id_user = ${userId}
  )`;
}

/**
 * Same as requestResponsibleExists, but identifies the responsible user by
 * e-mail (trimmed, case-insensitive). The e-mail always travels as a parameter.
 */
function requestResponsibleEmailExists(email: string): Prisma.Sql {
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM process_category_request_general pcrg
    INNER JOIN user_process_category_request_general upcrg
      ON upcrg.id_process_category = pcrg.id_process_category
    INNER JOIN [user] ru ON ru.id = upcrg.id_user
    WHERE pcrg.id_request_general = rg.id
      AND LOWER(LTRIM(RTRIM(ru.email))) = ${normalizeEmail(email)}
  )`;
}

/** Normalizes an e-mail used as a filter value (trim + lower case). */
function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Empaqueta un resultado como contenido MCP (texto JSON). */
function jsonResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

/** Helper que envuelve la ejecución de una tool con auditoría. */
async function withAudit<T>(
  ctx: ToolContext,
  tool: string,
  params: unknown,
  fn: () => Promise<{ result: unknown; rows?: number; gate?: ReadGate }>
): Promise<T> {
  try {
    const { result, rows, gate } = await fn();
    await ctx.audit.log({
      ts: new Date().toISOString(),
      agent: ctx.scope.agent,
      role: ctx.scope.role,
      companyIds: ctx.scope.companyIds,
      tool,
      params,
      outcome: 'ok',
      rows,
      ...(gate ? gateAuditTag(gate) : {}),
    });
    // Agent keys leave a trace in the request execution history (never throws).
    await recordAgentToolStep(ctx.scope, tool, params, { result });
    return jsonResult(result) as T;
  } catch (err) {
    const gateErr = err instanceof RequesterScopeRejection ? (err as RequesterScopeRejection & { gate?: ReadGate }) : null;
    await ctx.audit.log({
      ts: new Date().toISOString(),
      agent: ctx.scope.agent,
      role: ctx.scope.role,
      companyIds: ctx.scope.companyIds,
      tool,
      params,
      outcome: gateErr ? 'denied' : 'error',
      error: (err as Error).message,
      ...(gateErr?.gate ? gateAuditTag(gateErr.gate) : gateErr ? { readScope: 'requester' } : {}),
    });
    if (!gateErr) await recordAgentToolStep(ctx.scope, tool, params, { error: (err as Error).message });
    return {
      isError: true,
      content: [{ type: 'text' as const, text: `Error: ${(err as Error).message}` }],
    } as T;
  }
}

/**
 * Construye el fragmento SQL del filtro de empresa a partir de un CompanyFilter.
 *
 * - Admin sin acotar (`applyFilter: false`): devuelve `1 = 1` (ve TODO, sin
 *   restricción de empresa).
 * - Lista vacía (`applyFilter: true`, ids `[]`): devuelve `1 = 0` (ninguna
 *   fila) — nunca abre el filtro al pedir empresas fuera del alcance.
 * - Lista con ids: devuelve `<column> IN (...)`.
 */
function companyClause(column: string, filter: CompanyFilter): Prisma.Sql {
  if (!filter.applyFilter) {
    return Prisma.sql`1 = 1`;
  }
  if (filter.companyIds.length === 0) {
    return Prisma.sql`1 = 0`;
  }
  return Prisma.sql`${Prisma.raw(column)} IN (${Prisma.join(filter.companyIds)})`;
}

/**
 * Limpia espacios/saltos de línea sobrantes en las etiquetas de proceso y
 * categoría de una solicitud (los valores del catálogo suelen traer `\r\n`).
 */
function trimRequestLabels(row: Record<string, unknown>): void {
  for (const key of ['category', 'process'] as const) {
    if (typeof row[key] === 'string') row[key] = (row[key] as string).trim();
  }
}

/**
 * Cliente MS Graph (OneDrive) compartido, inicializado de forma perezosa a
 * partir de las MISMAS credenciales que usa el front-kronos para subir los
 * adjuntos. Si el entorno no trae credenciales de Graph, queda `null` y las
 * tools de adjuntos degradan a solo metadatos de BD (comportamiento previo).
 */
let graphClientSingleton: GraphClient | null | undefined;
function getGraphClient(): GraphClient | null {
  if (graphClientSingleton === undefined) {
    const cfg = loadGraphConfig();
    graphClientSingleton = cfg ? new GraphClient(cfg) : null;
  }
  return graphClientSingleton;
}

/** Cliente Teams app-only compartido y lazily inicializado. */
let teamsGraphClientSingleton: TeamsGraphClient | null | undefined;
function getTeamsGraphClient(): TeamsGraphClient | null {
  if (teamsGraphClientSingleton === undefined) {
    const cfg = loadTeamsGraphConfig();
    teamsGraphClientSingleton = cfg ? new TeamsGraphClient(cfg) : null;
  }
  return teamsGraphClientSingleton;
}

/** Tamaño máximo para devolver contenido base64 inline en get_attachment. */
const MAX_INLINE_BASE64_BYTES = 4 * 1024 * 1024; // 4 MB

/** Normaliza un GraphFile para la salida de las tools. */
function graphFileToOutput(f: GraphFile) {
  return {
    file_id: f.id,
    name: f.name,
    size: f.size,
    mime_type: f.mimeType,
    created: f.createdDateTime,
    modified: f.lastModifiedDateTime,
    download_url: f.downloadUrl,
    web_url: f.webUrl,
  };
}


// ---------------------------------------------------------------------------
// Límites y reglas de las tools de adjuntos y formulario dinámico.
// ---------------------------------------------------------------------------

/** Tamaño máximo (decodificado) de un adjunto subido por el MCP. */
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB
const MAX_FILE_NAME_LENGTH = 200;
const MAX_LABEL_LENGTH = 120;
/** type/subtype de un MIME (RFC 6838, sin parámetros). */
const MIME_TYPE_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;
/** driveItem id de OneDrive/SharePoint (alfanumérico con ! . _ -). */
const ONEDRIVE_ITEM_ID_RE = /^[A-Za-z0-9!._-]{1,200}$/;

/** Misma regla de la app (lib/orion/deletePolicy.ts). */
const DELETE_JUSTIFICATION_MIN = 10;
const DELETE_JUSTIFICATION_MAX = 1000;
/** Subprocesos de la doble llave de la app (lib/access-control.ts, lib/attachments/access.ts). */
const ADMIN_USERS_SUBPROCESS_URL = '/process/administration/users';
const DELETE_ATTACHMENTS_SUBPROCESS_URL = '/process/request-general/delete-attachments';
const DELETE_ATTACHMENTS_SUBPROCESS_NAME = 'eliminar adjuntos';
/** Campo del formulario que guarda el estado de firma Orion (lib/orion/fieldType.ts). */
const ORION_SIGNATURE_FIELD_TYPE = 'orion_signature';

const MAX_FORM_VALUES = 100;
const MAX_FORM_VALUE_LENGTH = 4000;

/**
 * Decodifica base64 de forma ESTRICTA: Buffer.from(x, 'base64') ignora
 * caracteres inválidos en silencio y subiría un archivo corrupto.
 */
function decodeStrictBase64(input: string): Buffer {
  const clean = input.replace(/\s+/g, '');
  if (clean.length === 0 || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
    throw new Error('contentBase64 no es base64 válido.');
  }
  return Buffer.from(clean, 'base64');
}

/** SQL Server 208 (Invalid object name): la tabla opcional aún no existe en esa BD. */
function isMissingTableError(err: unknown): boolean {
  const e = err as { message?: string; meta?: { code?: string | number } } | null;
  return String(e?.meta?.code ?? '') === '208' || /Invalid object name/i.test(String(e?.message ?? ''));
}

export const ENTITY_METADATA = {
  requests: {
    description:
      'Solicitudes generales (workflows) de la tabla requests_general. Filtradas por id_company.',
    companyColumn: 'requests_general.id_company',
    fields: [
      'id',
      'subject',
      'description',
      'status',
      'category',
      'process',
      'requester',
      'company',
      'id_company',
      'created_at',
      'date_resolution',
      'resolution',
      'url',
    ],
  },
  tickets: {
    description:
      'Tickets / casos de mesa de ayuda (tabla case). Filtrados por case.company (id_company).',
    companyColumn: 'case.company',
    fields: [
      'id_case',
      'subject_case',
      'description',
      'status',
      'priority',
      'case_type',
      'department',
      'requester',
      'technician',
      'technician_id',
      'category',
      'subcategory',
      'activity',
      'company',
      'creation_date',
      'end_date',
      'resolution',
    ],
  },
  processes: {
    description: 'Catálogo de procesos y subprocesos (global, no segmentado por empresa).',
    companyColumn: null,
    fields: ['id_process', 'process', 'process_url', 'subprocesses'],
  },
  activities: {
    description: 'Catálogo de actividades (global).',
    companyColumn: null,
    fields: ['id_activity', 'activity', 'id_subcategory'],
  },
  departments: {
    description: 'Catálogo de departamentos (global).',
    companyColumn: null,
    fields: ['id_department', 'department'],
  },
  categories: {
    description: 'Catálogo de categorías y subcategorías (global).',
    companyColumn: null,
    fields: ['id_category', 'category', 'subcategories'],
  },
  request_tasks: {
    description:
      'Tareas/actividades del workflow de las solicitudes (task_request_general). Una fila por actividad, con sus tiempos (start_date, end_date, date_resolution). Consulta masiva via kronos_list_request_tasks, sin pedir solicitud por solicitud.',
    companyColumn: 'requests_general.id_company (via id_request_general)',
    fields: [
      'id', 'id_request', 'id_task', 'task', 'id_status', 'status',
      'id_assigned', 'assignedTo', 'start_date', 'end_date',
      'date_resolution', 'resolution', 'id_company', 'company',
    ],
  },
  users: {
    description:
      'Usuarios. Solo se devuelven los pertenecientes a las empresas del alcance. Campos sensibles excluidos (password, tokens).',
    companyColumn: 'company_user.id_company (vía relación)',
    fields: Object.keys(USER_SAFE_SELECT),
  },
  bitacoras: {
    description:
      'Bitácora de Proceso (planta): una bitácora = un turno (ot_orden_trabajo) con supervisor, jefe de producción (quien verifica) y operarios sin usuario de SynerLink (ot_orden_operador, maestro ot_operador; las bitácoras anteriores al 2026-10-14 tienen auxiliares con usuario en ot_orden_operario), registros de intervenciones con hora del servidor en UTC, el operario que la hizo y el usuario de la sesión que la registró (ot_registro, inmutables), catálogo de actividades (ot_actividad) y confirmaciones Cerró (supervisor) / Verificó (jefe de producción) (ot_firma). Solo lectura vía kronos_list_bitacoras, kronos_get_bitacora, kronos_bitacora_actividad_reciente y kronos_list_bitacora_actividades. Nunca se exponen imágenes de firma, huellas ni IP.',
    companyColumn: 'ot_orden_trabajo.id_company / ot_actividad.id_company',
    fields: [
      'id', 'codigo (BP-xxxx, consecutivo por empresa)', 'id_company', 'company', 'producto', 'item_code', 'lote',
      'turno', 'area', 'orden_produccion_sap', 'estado (abierta|cerrada|verificada)', 'abierta_en', 'cerrada_en',
      'supervisor', 'jefe_produccion', 'operarios', 'registros (operario + usuario_sesion)', 'firmas (confirmaciones Cerró/Verificó)', 'ultima_actividad_en',
    ],
  },
  sgc_documents: {
    description:
      'SGC documental (esquema sgc): documentos controlados (sgc.document), sus versiones (sgc.document_version; current_version_id = vigente), tipos documentales, proceso y área, y firmas electrónicas del flujo de aprobación (sgc.signature). Los PDF controlados viven en OneDrive (SGC/<EMPRESA>/...) y se descargan por MS Graph con verificación SHA-256. Por política el MCP solo ve documentos VIGENTES de confidencialidad pública de empresas con el SGC activo, y solo entrega la versión vigente. Vía sgc_list_documents, sgc_get_document, sgc_download_document, sgc_list_document_types y sgc_master_list.',
    companyColumn: 'sgc.document.id_company (y sgc.company_config.is_active)',
    fields: [
      'id_document', 'code', 'title', 'company', 'document_type', 'process', 'area', 'confidentiality',
      'current_version (version_number, effective_date)', 'review_due_date', 'vigencia (vencido|por_vencer|al_dia|sin_fecha)',
      'versions[] (metadatos)', 'signatures[] (elaboró/revisó/aprobó)', 'text / content_base64 (sgc_download_document)', 'synerlink_path',
    ],
  },
  attachments: {
    description:
      'Adjuntos/documentos de una solicitud. El CONTENIDO binario NO se guarda en la base de datos: los archivos se suben a OneDrive (MS Graph) en la carpeta determinística SAPSEND/TEC/SG/Request-<id>. kronos_list_attachments devuelve DOS cosas: (a) "required_files" = la DEFINICIÓN de qué archivos exige el proceso (file_process_category: etiqueta, obligatoriedad, condición) y (b) "files" = los archivos REALES cargados en OneDrive (name, size, tipo, fechas, file_id y download_url temporal). kronos_get_attachment resuelve el archivo real (download_url y, opcional, base64) o la definición del proceso.',
    companyColumn: 'requests_general.id_company (via id_request_general)',
    fields: [
      'required_files[]: attachment_ref, id_file_process_category, file_label, required, active, conditional, condition_option',
      'files[]: file_id, name, size, mime_type, created, modified, download_url, web_url',
      'onedrive_folder', 'folder_url', 'onedrive_available',
    ],
  },
} as const;

/**
 * Capacidades del servidor: 39 tools en total = 27 de LECTURA (incluye 4 de la
 * Bitácora de Proceso y 2 del hilo de correo compartido) + 12 de ESCRITURA (3 de ellas solo PROPONEN).
 *
 * Las de escritura están acotadas (categorización, creación de solicitudes,
 * notas, resolución de tareas, adjuntos en OneDrive y formulario dinámico),
 * son parametrizadas, validan alcance/coherencia y se auditan. NO debilitan el
 * candado de solo lectura del resto del servidor.
 */
export const TOOL_CAPABILITIES = {
  /** 57 with "Consultar a un agente" on (CORREO_AGENTE_HABILITADO=true); 52 when off (2026-11-06: +proyecto_historial and proyecto_prs; 2026-11-13: +5 SGC tools; 2026-12-21: +kronos_log_agent_decision). */
  get totalTools(): number {
    return correoAgenteHabilitado() ? 57 : 57 - CORREO_AGENTE_TOOLS.length;
  },
  readOnly: [
    'kronos_metadata',
    'kronos_list_requests',
    'kronos_get_request',
    'kronos_list_request_notes',
    'kronos_list_request_tasks',
    'kronos_list_attachments',
    'kronos_get_attachment',
    'kronos_get_process_fields',
    'kronos_get_request_fields',
    'kronos_list_tickets',
    'kronos_get_ticket',
    'kronos_list_processes',
    'kronos_list_process_categories',
    'kronos_list_activities',
    'kronos_list_departments',
    'kronos_list_categories',
    'kronos_list_users',
    'kronos_search',
    'teams_list_meetings',
    'teams_list_transcripts',
    'teams_get_transcript',
    ...BITACORA_TOOLS,
    // «Consultar a un agente» (Correo, 2026-10-16): lectura SOLO del hilo compartido (concesión de 24 h).
    'correo_hilo_compartido',
    'correo_adjunto_compartido',
    // Proyectos (2026-10-18): lo que VE la persona de la concesión de 24 h (chat_project_grant).
    ...PROYECTOS_TOOLS_LECTURA,
    // SGC documental (2026-11-13): documentos vigentes públicos, detalle, descarga del PDF controlado y listado maestro.
    ...SGC_TOOLS,
  ],
  write: [
    'kronos_categorize_case',
    'kronos_categorize_request',
    'kronos_create_request',
    'kronos_add_note',
    'kronos_resolve_task',
    'kronos_upload_attachment',
    'kronos_delete_attachment',
    'kronos_set_request_fields',
    'kronos_request_ia_access',
    'kronos_log_agent_decision',
    // Propuestas sobre un hilo compartido: NO ejecutan; quedan PENDIENTES hasta que la persona confirma.
    'correo_proponer_respuesta',
    'correo_crear_solicitud_desde_hilo',
    'correo_agregar_nota',
    // Proyectos: PROPUESTAS a nombre de la persona de la concesión; solo ella las confirma en SynerLink.
    ...PROYECTOS_TOOLS_PROPUESTA,
  ],
  /**
   * Administración de usuarios (2026-10-22, solicitud #6283): solo se registran para las
   * llaves con el bloque `usuarios` en MCP_API_KEYS. No cuentan en totalTools.
   */
  usuarios: [...USUARIOS_TOOLS],
  /**
   * Agent-initiated chat message (2026-11-24, msgs 38807–38809): registered ONLY for keys that list
   * it in allowedTools and carry agentCode (default off). Not counted in totalTools.
   */
  agentMessage: [...AGENT_MESSAGE_TOOLS],
  /**
   * Sales offer draft on behalf of the person of the turn (2026-12-14, src/tools/salesOffer.ts): registered
   * ONLY for keys that list it in allowedTools and carry agentCode. Not counted in totalTools.
   */
  salesOffer: [...SALES_OFFER_TOOLS],
  /**
   * Help-desk case on behalf of the person of the turn (2026-12-16, src/tools/ticketCreate.ts): registered
   * ONLY for keys that list it in allowedTools and carry agentCode. Not counted in totalTools.
   */
  ticketCreate: [...TICKET_CREATE_TOOLS],
  /**
   * Help-desk case resolution on behalf of the person of the turn (2026-12-21, src/tools/ticketResolve.ts):
   * registered ONLY for keys that list it in allowedTools and carry agentCode. Not counted in totalTools.
   */
  ticketResolve: [...TICKET_RESOLVE_TOOLS],
  /**
   * "Mis tableros" (2026-12-10, src/tools/dashboards.ts): registered ONLY for keys that list them in
   * allowedTools (dashboard_save also needs agentCode). Codes in api_permission (2026-12-10 seed, TEST only).
   * Not counted in totalTools.
   */
  dashboards: [...DASHBOARD_TOOLS],
  /**
   * Project administration on behalf of the person of the turn (2026-12-17, src/tools/projectAdmin.ts):
   * proyecto_actualizar and proyecto_miembros (preview + confirmed apply) plus the apply permission
   * proyecto_aplicar_cambios (not a tool). Default grant to keys with agentCode. Not counted in totalTools.
   */
  projectAdmin: [...PROJECT_ADMIN_CODES],
  /** Direct chat of the person of the turn, inside a project (2026-12-26, src/tools/directChat.ts). Off without MCP_DIRECT_CHAT_AGENTS. Not counted. */
  directChat: [...DIRECT_CHAT_TOOLS],
  /** Read-only approval check for other connectors (2026-12-23, src/tools/chatApproval.ts). File keys that list it. Not counted. */
  chatApproval: [...CHAT_APPROVAL_TOOLS],
  /**
   * Attendance (2026-12-14, src/tools/attendance.ts): live read-only CronoSeg data, registered ONLY for keys that list
   * them in allowedTools and reach FARMALOGICA S.A. Not counted in totalTools.
   */
  attendance: [...ATTENDANCE_TOOLS],
  writeNote:
    'El servidor tiene rutas de escritura acotadas: categorización (caso: category_case; solicitud: process_category_request_general), creación de solicitudes (kronos_create_request: inserta requests_general + workflow + notificaciones), notas de bitácora (kronos_add_note) y resolución de actividades del workflow (kronos_resolve_task: cierra task_request_general con id_status=2 + date_resolution/end_date + id_executor_final, respetando el gate secuencial y avanzando el flujo), subida de adjuntos a OneDrive (kronos_upload_attachment: carpeta SAPSEND/TEC/SG/Request-<id> o SAPSEND/TEC/MA/Ticket-<id>, sin sobrescribir archivos existentes), eliminación de adjuntos (kronos_delete_attachment: solo key admin + usuario con doble llave de la app, justificación obligatoria, rechaza documentos con flujo de firma Orion y deja nota en la bitácora) y diligenciamiento del formulario dinámico (kronos_set_request_fields: UPSERT en request_form_value, sin campos de firma Orion ni solicitudes cerradas) y radicación de solicitudes de conectores IA a nombre de una persona (kronos_request_ia_access: la empresa se deduce del permiso de la persona sobre el agente de la key, nunca GSS; tope diario y sin duplicados), y PROPUESTAS sobre Proyectos (proyecto_proponer_*: solo insertan chat_project_proposal pendiente + aviso en el chat + auditoría; nada se ejecuta sin la confirmación de la persona en SynerLink). Todas parametrizadas, validadas por alcance de empresa y auditadas. El candado assertReadOnlySql sigue intacto para las tools de lectura.',
} as const;

/**
 * Envuelve el McpServer para que `server.tool(nombre, ...)` SOLO registre las
 * herramientas de la lista blanca de la key. Las demás no se registran: no
 * aparecen en tools/list y una llamada directa responde "tool not found".
 */
export function restrictToAllowedTools(server: McpServer, allowed: ReadonlySet<string>): McpServer {
  return new Proxy(server, {
    get(target, prop, receiver) {
      if (prop === 'tool') {
        return (name: string, ...rest: unknown[]) => {
          if (!allowed.has(name)) return undefined;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return (target.tool as any).call(target, name, ...rest);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

export function registerTools(rawServer: McpServer, ctx: ToolContext): void {
  const server = ctx.scope.allowedTools
    ? restrictToAllowedTools(rawServer, new Set(ctx.scope.allowedTools))
    : rawServer;
  const prisma = getPrisma();

  // Radicación de solicitudes de conectores IA a nombre de una persona.
  registerIaAccessTool(server, ctx);

  // Administración de usuarios: SOLO llaves con el bloque `usuarios` (src/tools/usuarios.ts).
  registerUsuariosTools(server, { scope: ctx.scope, audit: ctx.audit });

  // Agent-initiated message to a person (src/tools/agentMessage.ts): only keys that list it explicitly.
  registerAgentMessageTool(server, { scope: ctx.scope, audit: ctx.audit });

  // Sales offer draft for the person of the turn (src/tools/salesOffer.ts): only keys that list it explicitly.
  registerSalesOfferTool(server, { scope: ctx.scope, audit: ctx.audit });
  registerSalesOfferSubmitTool(server, { scope: ctx.scope, audit: ctx.audit });

  // Help-desk case for the person of the turn (src/tools/ticketCreate.ts): only keys that list it explicitly.
  registerTicketCreateTool(server, { scope: ctx.scope, audit: ctx.audit });

  // Help-desk case resolution by the person of the turn (src/tools/ticketResolve.ts): only keys that list it explicitly.
  registerTicketResolveTool(server, { scope: ctx.scope, audit: ctx.audit });

  // Written approval of a person, checked for another connector (src/tools/chatApproval.ts): only keys that list it.
  registerChatApprovalTool(server, { scope: ctx.scope, audit: ctx.audit });

  // "Mis tableros" (src/tools/dashboards.ts): only keys that list the tools explicitly.
  registerDashboardTools(server, { scope: ctx.scope, audit: ctx.audit });

  // Project administration with preview + confirmation (src/tools/projectAdmin.ts): default grant to agent keys.
  registerProjectAdminTools(server, { scope: ctx.scope, audit: ctx.audit });
  // Direct chat with the person of the turn, inside a project (src/tools/directChat.ts): agents in MCP_DIRECT_CHAT_AGENTS.
  registerDirectChatTools(server, { scope: ctx.scope, audit: ctx.audit });
  // Attendance (src/tools/attendance.ts): live CronoSeg reads, only keys that list the tools explicitly.
  registerAttendanceTools(server, {
    scope: ctx.scope,
    audit: ctx.audit,
    resolveCompanyId: async () => {
      const rows = await queryReadOnly<{ id_company: number }>(
        Prisma.sql`SELECT TOP 1 id_company FROM company WHERE LTRIM(RTRIM(company)) = ${ATTENDANCE_COMPANY_NAME}`,
      );
      return rows[0]?.id_company ?? null;
    },
  });

  // «Consultar a un agente» desde el Correo: 2 lecturas del hilo compartido + 3 PROPUESTAS que la
  // persona confirma en el chat (src/tools/correoAgente.ts).
  // Solo con CORREO_AGENTE_HABILITADO=true (apagado por defecto, pendiente de Gobierno IA).
  if (correoAgenteHabilitado()) registerCorreoAgenteTools(server, { scope: ctx.scope, audit: ctx.audit });

  // Proyectos y su cronograma (2026-10-18): 4 lecturas + 6 PROPUESTAS a nombre de la persona de
  // la concesión, que solo ella confirma en SynerLink (src/tools/proyectos.ts).
  registerProyectosTools(server, { scope: ctx.scope, audit: ctx.audit });

  // Bitácora de Proceso (planta): 4 tools de SOLO LECTURA (src/tools/bitacoraProceso.ts).
  registerBitacoraTools(server, {
    scope: ctx.scope,
    maxPageSize: ctx.maxPageSize,
    defaultPageSize: ctx.defaultPageSize,
    withAudit: (tool, params, fn) => withAudit(ctx, tool, params, fn),
    companyClause,
    isMissingTableError,
  });

  // SGC documental: 5 tools de SOLO LECTURA (src/tools/sgcDocumentos.ts).
  registerSgcTools(server, {
    scope: ctx.scope,
    maxPageSize: ctx.maxPageSize,
    defaultPageSize: ctx.defaultPageSize,
    withAudit: (tool, params, fn) => withAudit(ctx, tool, params, fn),
    companyClause,
    isMissingTableError,
    getGraphClient,
  });

  // ---------------------------------------------------------------------------
  // Teams / transcripciones
  // ---------------------------------------------------------------------------
  server.tool(
    'teams_list_meetings',
    'Lista las reuniones de Teams del usuario configurado en Microsoft Graph, más recientes primero. Requiere permisos de aplicación Calendars.Read; solo devuelve reuniones online por defecto.',
    {
      daysBack: z.number().int().min(0).max(365).default(30).describe('Días hacia atrás. Por defecto 30.'),
      daysForward: z.number().int().min(0).max(365).default(0).describe('Días hacia adelante. Por defecto 0.'),
      limit: z.number().int().min(1).max(100).default(25).describe('Máximo de reuniones. Por defecto 25.'),
      onlyOnline: z.boolean().default(true).describe('Solo reuniones de Teams online. Por defecto true.'),
    },
    async (args) =>
      withAudit(ctx, 'teams_list_meetings', args, async () => {
        const graph = getTeamsGraphClient();
        if (!graph) throw new Error('Teams/Graph no está configurado: falta MICROSOFTGRAPHUSERROUTE o MICROSOFTGRAPHUSERID.');
        const meetings = await graph.listMeetings(args);
        return { result: { count: meetings.length, meetings }, rows: meetings.length };
      })
  );

  server.tool(
    'teams_list_transcripts',
    'Lista las transcripciones disponibles para una reunión de Teams. Indique meetingId o joinUrl. Requiere OnlineMeetingTranscript.Read.All con consentimiento de administrador.',
    {
      meetingId: z.string().trim().min(1).optional().describe('Id onlineMeeting de Microsoft Graph.'),
      joinUrl: z.string().trim().min(1).optional().describe('URL de unión de Teams; el MCP resuelve el meetingId.'),
    },
    async (args) =>
      withAudit(ctx, 'teams_list_transcripts', args, async () => {
        const graph = getTeamsGraphClient();
        if (!graph) throw new Error('Teams/Graph no está configurado: falta MICROSOFTGRAPHUSERROUTE o MICROSOFTGRAPHUSERID.');
        const result = await graph.listTranscripts(args.meetingId, args.joinUrl);
        return { result, rows: result.transcripts.length };
      })
  );

  server.tool(
    'teams_get_transcript',
    'Obtiene el contenido de una transcripción de Teams. Por defecto devuelve texto con timestamps sin nombres de hablantes, formato permitido por el tenant actual; use format=vtt solo si el tenant habilitó speaker attribution.',
    {
      meetingId: z.string().trim().min(1).optional().describe('Id onlineMeeting de Microsoft Graph.'),
      joinUrl: z.string().trim().min(1).optional().describe('URL de unión de Teams; el MCP resuelve el meetingId.'),
      transcriptId: z.string().trim().min(1).optional().describe('Id de una transcripción concreta; por defecto la más reciente.'),
      format: z.enum(['text', 'vtt']).default('text').describe('text (sin speaker attribution) o vtt (con speaker attribution).'),
    },
    async (args) =>
      withAudit(ctx, 'teams_get_transcript', args, async () => {
        const graph = getTeamsGraphClient();
        if (!graph) throw new Error('Teams/Graph no está configurado: falta MICROSOFTGRAPHUSERROUTE o MICROSOFTGRAPHUSERID.');
        const result = await graph.getTranscript(args);
        return { result, rows: result.content ? 1 : 0 };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_metadata
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_metadata',
    'Describe las entidades y campos disponibles, el alcance (empresas) de la API key actual, y las capacidades del servidor (16 tools de lectura + 4 de escritura: 2 de categorización y 1 de creación de solicitudes).',
    {},
    async () =>
      withAudit(ctx, 'kronos_metadata', {}, async () => ({
        result: {
          agent: ctx.scope.agent,
          role: ctx.scope.role,
          allCompanies: ctx.scope.allCompanies,
          allowedCompanyIds: ctx.scope.allCompanies ? '*' : ctx.scope.companyIds,
          // El servidor ya no es 100% solo lectura: una sola ruta de escritura
          // acotada a categorización (ver capabilities.write).
          readOnly: false,
          capabilities: TOOL_CAPABILITIES,
          paging: { defaultPageSize: ctx.defaultPageSize, maxPageSize: ctx.maxPageSize },
          entities: ENTITY_METADATA,
        },
      }))
  );

  // ---------------------------------------------------------------------------
  // kronos_list_requests  (requests_general)
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_list_requests',
    'Lista solicitudes generales (workflows). Filtra SIEMPRE por las empresas del alcance. Permite filtrar por responsable (encargado del proceso) con responsibleUserId (user.id) o responsibleEmail, y por solicitante (quien radicó la solicitud) con requesterId (user.id) o requesterEmail. Los filtros se combinan entre sí (Y). Paginada.',
    {
      companyId: z
        .number()
        .int()
        .optional()
        .describe('Empresa a consultar; se interseca con el alcance de la key.'),
      status: z.number().int().optional().describe('Filtra por id de estado (status_req).'),
      responsibleUserId: z
        .string()
        .optional()
        .describe(
          'Filtra solicitudes donde este usuario (user.id) es ENCARGADO/responsable del proceso asignado a la solicitud.'
        ),
      responsibleEmail: z
        .string()
        .trim()
        .email()
        .max(255)
        .optional()
        .describe(
          'Igual que responsibleUserId, pero identificando al responsable por su correo (sin distinguir mayúsculas).'
        ),
      requesterId: z
        .string()
        .optional()
        .describe('Filtra solicitudes RADICADAS por este usuario (user.id del solicitante).'),
      requesterEmail: z
        .string()
        .trim()
        .email()
        .max(255)
        .optional()
        .describe(
          'Filtra solicitudes RADICADAS por la persona con este correo (sin distinguir mayúsculas).'
        ),
      limit: z.number().int().optional(),
      offset: z.number().int().optional(),
      ...TURN_ARGS,
    },
    async (args) =>
      withAudit(ctx, 'kronos_list_requests', args, async () => {
        const gate = await gateFor(ctx, args);
        const filter = effectiveCompanyFilter(ctx.scope, args.companyId ?? null);
        const limit = clampLimit(ctx, args.limit);
        const offset = clampOffset(args.offset);

        const where: Prisma.Sql[] = [companyClause('rg.id_company', filter)];
        if (gate.mode === 'requester') where.push(requestVisibilitySql(gate, 'rg'));
        if (args.status !== undefined) {
          where.push(Prisma.sql`rg.status_req = ${args.status}`);
        }
        if (args.responsibleUserId !== undefined) {
          where.push(requestResponsibleExists(args.responsibleUserId));
        }
        if (args.responsibleEmail !== undefined) {
          where.push(requestResponsibleEmailExists(args.responsibleEmail));
        }
        if (args.requesterId !== undefined) {
          where.push(Prisma.sql`rg.id_requester = ${args.requesterId}`);
        }
        if (args.requesterEmail !== undefined) {
          where.push(Prisma.sql`EXISTS (
            SELECT 1 FROM [user] rq
            WHERE rq.id = rg.id_requester
              AND LOWER(LTRIM(RTRIM(rq.email))) = ${normalizeEmail(args.requesterEmail)}
          )`);
        }
        const whereSql = Prisma.join(where, ' AND ');

        const rows = await queryReadOnly<Record<string, unknown>>(Prisma.sql`
          SELECT rg.id, rg.subject_request AS subject, rg.[description],
                 rg.status_req AS id_status, sc.status AS status,
                 cr.category AS category, pc.process AS process,
                 STUFF((SELECT ', ' + ru.name
                    FROM user_process_category_request_general upcrg2
                    INNER JOIN [user] ru ON ru.id = upcrg2.id_user
                    WHERE upcrg2.id_process_category = pcrg.id_process_category
                    FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, '') AS responsible,
                 rg.id_company, c.company, u.name AS requester,
                 rg.created_at, rg.date_resolution, rg.resolution, rg.url
          FROM requests_general rg
          INNER JOIN company c ON c.id_company = rg.id_company
          LEFT JOIN status_case sc ON sc.id_status_case = rg.status_req
          LEFT JOIN [user] u ON u.id = rg.id_requester
          LEFT JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
          LEFT JOIN process_category pc ON pc.id = pcrg.id_process_category
          LEFT JOIN category_request cr ON cr.id = pc.id_category_request
          WHERE ${whereSql}
          ORDER BY rg.id DESC
          OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY
        `);

        for (const r of rows) trimRequestLabels(r);
        return { result: { count: rows.length, limit, offset, data: rows }, rows: rows.length, gate };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_get_request
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_get_request',
    'Obtiene una solicitud por id, con sus notas/seguimientos y las tareas del workflow (con tiempos). Solo la devuelve si pertenece a una empresa del alcance.',
    { id: z.number().int().describe('id de la solicitud (requests_general.id).'), ...TURN_ARGS },
    async (args) =>
      withAudit(ctx, 'kronos_get_request', args, async () => {
        const gate = await gateFor(ctx, args);
        const filter = effectiveCompanyFilter(ctx.scope, null);
        const rows = await queryReadOnly<Record<string, unknown>>(Prisma.sql`
          SELECT rg.id, rg.subject_request AS subject, rg.[description],
                 rg.status_req AS id_status, sc.status AS status,
                 cr.category AS category, pc.process AS process,
                 STUFF((SELECT ', ' + ru.name
                    FROM user_process_category_request_general upcrg2
                    INNER JOIN [user] ru ON ru.id = upcrg2.id_user
                    WHERE upcrg2.id_process_category = pcrg.id_process_category
                    FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, '') AS responsible,
                 rg.id_company, c.company, u.name AS requester,
                 rg.created_at, rg.date_resolution, rg.resolution, rg.url
          FROM requests_general rg
          INNER JOIN company c ON c.id_company = rg.id_company
          LEFT JOIN status_case sc ON sc.id_status_case = rg.status_req
          LEFT JOIN [user] u ON u.id = rg.id_requester
          LEFT JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
          LEFT JOIN process_category pc ON pc.id = pcrg.id_process_category
          LEFT JOIN category_request cr ON cr.id = pc.id_category_request
          WHERE rg.id = ${args.id} AND ${companyClause('rg.id_company', filter)} AND ${requestVisibilitySql(gate, 'rg')}
        `);

        const request = rows[0] ?? null;
        if (!request) {
          if (gate.mode === 'requester') notVisible(gate);
          return { result: null, rows: 0 };
        }
        trimRequestLabels(request);

        // Notas/seguimientos de la solicitud (solo tras confirmar el alcance).
        const notes = await queryReadOnly<unknown>(Prisma.sql`
          SELECT n.id_note, n.note, u.name AS createdBy, n.creation_date
          FROM notes n
          LEFT JOIN [user] u ON u.id = n.created_by
          WHERE n.id_request = ${args.id}
          ORDER BY n.id_note DESC
        `);

        // Tareas del workflow de la solicitud, con sus tiempos.
        const tasks = await queryReadOnly<unknown>(Prisma.sql`
          SELECT trg.id, trg.id_task, tpc.task AS task, trg.id_status,
                 sc.status, trg.id_assigned, u.name AS assignedTo,
                 trg.start_date, trg.end_date, trg.date_resolution, trg.resolution
          FROM task_request_general trg
          LEFT JOIN task_process_category tpc ON tpc.id = trg.id_task
          LEFT JOIN status_case sc ON sc.id_status_case = trg.id_status
          LEFT JOIN [user] u ON u.id = trg.id_assigned
          WHERE trg.id_request_general = ${args.id}
          ORDER BY trg.id ASC
        `);
        return { result: { ...request, notes, tasks }, rows: 1, gate };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_list_request_notes  (vista vw_notas_solicitudes)
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_list_request_notes',
    'Lista notas/seguimientos de solicitudes desde la vista vw_notas_solicitudes, de forma eficiente y paginada (pensada para consultar TODAS las notas sin pedir solicitud por solicitud). Filtra SIEMPRE por las empresas del alcance. Permite acotar por solicitud (requestId) y empresa (companyId).',
    {
      requestId: z
        .number()
        .int()
        .optional()
        .describe('Acota a las notas de una solicitud (vw_notas_solicitudes.ID_Solicitud).'),
      companyId: z
        .number()
        .int()
        .optional()
        .describe('Empresa a consultar; se interseca con el alcance de la key.'),
      limit: z.number().int().optional(),
      offset: z.number().int().optional(),
      ...TURN_ARGS,
    },
    async (args) =>
      withAudit(ctx, 'kronos_list_request_notes', args, async () => {
        const gate = await gateFor(ctx, args);
        const filter = effectiveCompanyFilter(ctx.scope, args.companyId ?? null);
        const limit = clampLimit(ctx, args.limit);
        const offset = clampOffset(args.offset);

        // El alcance por empresa se aplica ligando la nota con su solicitud
        // mediante la columna ID_Solicitud de la vista.
        const where: Prisma.Sql[] = [companyClause('rg.id_company', filter)];
        if (gate.mode === 'requester') where.push(requestVisibilitySql(gate, 'rg'));
        if (args.requestId !== undefined) {
          where.push(Prisma.sql`vn.ID_Solicitud = ${args.requestId}`);
        }
        const whereSql = Prisma.join(where, ' AND ');

        const rows = await queryReadOnly<unknown>(Prisma.sql`
          SELECT vn.id_note, vn.ID_Solicitud AS id_request, vn.Nota AS note,
                 vn.Creador_Nota AS createdBy, vn.Fecha_Nota AS creationDate,
                 rg.id_company, c.company
          FROM vw_notas_solicitudes vn
          INNER JOIN requests_general rg ON rg.id = vn.ID_Solicitud
          INNER JOIN company c ON c.id_company = rg.id_company
          WHERE ${whereSql}
          ORDER BY vn.ID_Solicitud DESC, vn.id_note DESC
          OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY
        `);
        return { result: { count: rows.length, limit, offset, data: rows }, rows: rows.length, gate };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_list_request_tasks  (task_request_general, masivo)
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_list_request_tasks',
    'Lista en bloque las tareas/actividades del workflow de las solicitudes (tabla task_request_general), de forma eficiente y paginada, para NO pedir solicitud por solicitud con kronos_get_request. Filtra SIEMPRE por las empresas del alcance. Permite acotar por solicitud (requestId), empresa (companyId), proceso (processCategoryId), responsable (assignedUserId) y solo abiertas (openOnly). Devuelve los tiempos (start_date, end_date, date_resolution) de cada actividad.',
    {
      requestId: z
        .number()
        .int()
        .optional()
        .describe('Acota a las tareas de una solicitud (task_request_general.id_request_general).'),
      companyId: z
        .number()
        .int()
        .optional()
        .describe('Empresa a consultar; se interseca con el alcance de la key.'),
      processCategoryId: z
        .number()
        .int()
        .optional()
        .describe('Acota a las tareas de un proceso (task_process_category.id_process_category).'),
      assignedUserId: z
        .string()
        .optional()
        .describe('Acota a las tareas asignadas a este usuario (task_request_general.id_assigned = user.id).'),
      openOnly: z
        .boolean()
        .optional()
        .describe('true = solo tareas abiertas (ni Resueltas = 2 ni Canceladas = 3).'),
      limit: z.number().int().optional(),
      offset: z.number().int().optional(),
      ...TURN_ARGS,
    },
    async (args) =>
      withAudit(ctx, 'kronos_list_request_tasks', args, async () => {
        const gate = await gateFor(ctx, args);
        const filter = effectiveCompanyFilter(ctx.scope, args.companyId ?? null);
        const limit = clampLimit(ctx, args.limit);
        const offset = clampOffset(args.offset);

        // El alcance por empresa se aplica ligando la tarea con su solicitud.
        const where: Prisma.Sql[] = [companyClause('rg.id_company', filter)];
        if (gate.mode === 'requester') where.push(requestVisibilitySql(gate, 'rg'));
        if (args.requestId !== undefined) {
          where.push(Prisma.sql`trg.id_request_general = ${args.requestId}`);
        }
        if (args.processCategoryId !== undefined) {
          where.push(Prisma.sql`tpc.id_process_category = ${args.processCategoryId}`);
        }
        if (args.assignedUserId !== undefined && args.assignedUserId.trim()) {
          where.push(Prisma.sql`trg.id_assigned = ${args.assignedUserId.trim()}`);
        }
        if (args.openOnly) {
          where.push(Prisma.sql`trg.id_status NOT IN (2, 3)`);
        }
        const whereSql = Prisma.join(where, ' AND ');

        const rows = await queryReadOnly<unknown>(Prisma.sql`
          SELECT trg.id, trg.id_request_general AS id_request, trg.id_task,
                 tpc.task AS task, trg.id_status, sc.status,
                 trg.id_assigned, u.name AS assignedTo,
                 trg.start_date, trg.end_date, trg.date_resolution, trg.resolution,
                 rg.id_company, c.company
          FROM task_request_general trg
          INNER JOIN requests_general rg ON rg.id = trg.id_request_general
          INNER JOIN company c ON c.id_company = rg.id_company
          LEFT JOIN task_process_category tpc ON tpc.id = trg.id_task
          LEFT JOIN status_case sc ON sc.id_status_case = trg.id_status
          LEFT JOIN [user] u ON u.id = trg.id_assigned
          WHERE ${whereSql}
          ORDER BY trg.id_request_general DESC, trg.id ASC
          OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY
        `);
        return { result: { count: rows.length, limit, offset, data: rows }, rows: rows.length, gate };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_list_attachments  (adjuntos/documentos de una solicitud)
  //
  // MODELO DE DATOS (importante): en SynerLink/Kronos el CONTENIDO de los
  // archivos NO se guarda en la base de datos. Los documentos se cargan a
  // OneDrive/SharePoint (MS Graph). En la BD solo hay:
  //   - file_process_category: DEFINICIÓN de qué archivos requiere cada proceso
  //     (etiqueta, obligatoriedad, condición vía file_condition_option).
  //   - requests_general.url: PUNTERO de texto libre a la carpeta/URL donde se
  //     guardaron los documentos de esa solicitud (opcional; muchas vacío).
  // Por eso esta tool devuelve METADATOS: los archivos requeridos por el proceso
  // de la solicitud + el puntero de carpeta de la solicitud. No existe un id ni
  // un binario por archivo efectivamente cargado.
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_list_attachments',
    'Lista los adjuntos/documentos de una solicitud. Devuelve DOS bloques: (1) "required_files" = la DEFINICIÓN de los archivos que exige el proceso (etiqueta, obligatorio/opcional, condición), y (2) "files" = los archivos REALES cargados en OneDrive (MS Graph) para esa solicitud, en la carpeta SAPSEND/TEC/SG/Request-<id>, con name, size, mime_type, fechas, file_id y download_url (enlace temporal de descarga directa). Use el file_id o el name en kronos_get_attachment para traer un archivo puntual. Filtra SIEMPRE por las empresas del alcance. No hay adjuntos a nivel de tarea en el modelo actual.',
    {
      requestId: z
        .number()
        .int()
        .describe('id de la solicitud (requests_general.id) cuyos adjuntos se listan.'),
      taskId: z
        .number()
        .int()
        .optional()
        .describe('Opcional. id de una tarea del workflow (task_request_general.id). El modelo actual NO guarda adjuntos por tarea; si se pasa, se devuelve una nota indicándolo, junto con los adjuntos de la solicitud.'),
      ...TURN_ARGS,
    },
    async (args) =>
      withAudit(ctx, 'kronos_list_attachments', args, async () => {
        const gate = await gateFor(ctx, args);
        const filter = effectiveCompanyFilter(ctx.scope, null);

        // 1. La solicitud existe y pertenece al alcance. Resolvemos su proceso
        //    (vía la tabla puente process_category_request_general, que es la
        //    fuente autoritativa del proceso — la columna directa
        //    requests_general.id_process_category está poblada solo en parte) y
        //    su puntero de carpeta (url) en una sola consulta.
        const reqRows = await queryReadOnly<Record<string, unknown>>(Prisma.sql`
          SELECT rg.id, rg.subject_request AS subject,
                 pcrg.id_process_category AS id_process_category,
                 pc.process AS process, rg.url AS folder_url,
                 rg.id_company, c.company
          FROM requests_general rg
          INNER JOIN company c ON c.id_company = rg.id_company
          LEFT JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
          LEFT JOIN process_category pc ON pc.id = pcrg.id_process_category
          WHERE rg.id = ${args.requestId} AND ${companyClause('rg.id_company', filter)} AND ${requestVisibilitySql(gate, 'rg')}
        `);
        const request = reqRows[0];
        if (!request) {
          if (gate.mode === 'requester') notVisible(gate);
          return { result: null, rows: 0 };
        }
        // Restricted flow (view without download): only participants, and never direct links.
        const docs = await restrictedDocumentsState(gate, args.requestId);
        if (docs.restricted && !docs.participant) notVisible(gate, RESTRICTED_DOCUMENTS);

        const idProcessCategory = request.id_process_category as number | null;

        // 2. Definición de archivos requeridos por el proceso de la solicitud,
        //    con su condición (si el archivo solo se pide para cierta opción).
        let files: Record<string, unknown>[] = [];
        if (idProcessCategory != null) {
          files = await queryReadOnly<Record<string, unknown>>(Prisma.sql`
            SELECT fpc.id AS id_file_process_category, fpc.file_label,
                   fpc.required, fpc.active, fpc.display_order,
                   fco.id_option AS condition_option_id,
                   pffo.option_label AS condition_option_label
            FROM file_process_category fpc
            LEFT JOIN file_condition_option fco ON fco.id_file_process_category = fpc.id
            LEFT JOIN process_form_field_option pffo ON pffo.id = fco.id_option
            WHERE fpc.id_process_category = ${idProcessCategory} AND fpc.active = 1
            ORDER BY ISNULL(fpc.display_order, 2147483647), fpc.id
          `);
        }

        const attachments = files.map((f) => ({
          // Ref estable (no es un id de archivo cargado; identifica la definición
          // del archivo requerido dentro de esta solicitud).
          attachment_ref: `${args.requestId}:${f.id_file_process_category}`,
          id_request: args.requestId,
          id_file_process_category: f.id_file_process_category,
          file_label: f.file_label,
          required: f.required,
          active: f.active,
          conditional: f.condition_option_id != null,
          condition_option: f.condition_option_id != null
            ? { id_option: f.condition_option_id, label: f.condition_option_label }
            : null,
          // El binario no está en la BD; se resuelve por la carpeta de la solicitud.
          folder_url: request.folder_url ?? null,
          content_available: false,
        }));

        const taskNote = args.taskId !== undefined
          ? 'El modelo de datos de Kronos/SynerLink no almacena adjuntos por tarea (task_request_general no tiene columnas de archivo). Se devuelven los adjuntos de la solicitud.'
          : undefined;

        // 3. Archivos REALES en OneDrive (vía MS Graph), en la carpeta
        //    determinística de la solicitud: SAPSEND/TEC/SG/Request-<id>.
        //    Reutiliza las credenciales app-only del front. Si Graph no está
        //    configurado o falla, se degrada a solo metadatos (no rompe la tool).
        const graph = getGraphClient();
        let realFiles: ReturnType<typeof graphFileToOutput>[] = [];
        let graphError: string | undefined;
        const folderPath = requestFolderPath(args.requestId);
        if (graph) {
          try {
            const files = await graph.listFolderFiles(folderPath);
            realFiles = files.map(graphFileToOutput);
            if (docs.restricted) realFiles = realFiles.map((f) => ({ ...f, download_url: null, web_url: null }));
          } catch (err) {
            graphError = (err as Error).message;
          }
        }

        return {
          result: {
            id_request: args.requestId,
            subject: request.subject,
            process: typeof request.process === 'string' ? (request.process as string).trim() : request.process,
            id_company: request.id_company,
            company: request.company,
            folder_url: request.folder_url ?? null,
            // Carpeta REAL en OneDrive (convención del front-kronos).
            onedrive_folder: folderPath,
            storage_note:
              'Los documentos reales se cargan a OneDrive (MS Graph), no a la base de datos. "required_files" son las definiciones de archivos que exige el proceso; "files" son los archivos REALES cargados en la carpeta OneDrive de la solicitud (con download_url temporal y file_id para kronos_get_attachment).',
            ...(taskNote ? { task_note: taskNote } : {}),
            // Definiciones exigidas por el proceso (comportamiento histórico).
            required_files_count: attachments.length,
            required_files: attachments,
            // Archivos reales en OneDrive.
            onedrive_available: graph != null,
            ...(graphError ? { onedrive_error: graphError } : {}),
            files_count: realFiles.length,
            files: realFiles,
            ...(docs.restricted ? { view_only: true, view_only_note: RESTRICTED_DOCUMENTS } : {}),
          },
          rows: realFiles.length || attachments.length,
          gate,
        };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_get_attachment  (puntero de un adjunto puntual)
  //
  // Como el binario NO está en la BD (vive en OneDrive/SharePoint), esta tool
  // NO devuelve base64. Devuelve el PUNTERO resolvable (carpeta de la solicitud)
  // más los metadatos del archivo requerido, y un aviso explícito de que el
  // contenido debe obtenerse desde OneDrive/SharePoint. El attachment_ref tiene
  // el formato "<requestId>:<id_file_process_category>" que entrega
  // kronos_list_attachments.
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_get_attachment',
    'Obtiene un adjunto de una solicitud. Tiene DOS modos: (A) ARCHIVO REAL de OneDrive: pase "requestId" + "fileId" (el file_id que entrega kronos_list_attachments en "files"), o "requestId" + "fileName"; devuelve metadatos del archivo real y un download_url temporal (descarga directa sin auth), y opcionalmente el contenido en base64 si es pequeño y se pide includeContent=true. (B) DEFINICIÓN del archivo requerido por el proceso: pase "attachmentRef" con formato "<requestId>:<id_file_process_category>"; devuelve la definición (etiqueta, obligatoriedad, condición) y el puntero de carpeta, sin binario. Filtra SIEMPRE por las empresas del alcance.',
    {
      attachmentRef: z
        .string()
        .regex(/^\d+:\d+$/, 'attachmentRef debe tener el formato "<requestId>:<id_file_process_category>".')
        .optional()
        .describe('Modo B (definición del proceso): "<requestId>:<id_file_process_category>" (de kronos_list_attachments.required_files).'),
      requestId: z
        .number()
        .int()
        .optional()
        .describe('Modo A (archivo real): id de la solicitud (requests_general.id).'),
      fileId: z
        .string()
        .optional()
        .describe('Modo A: file_id (driveItem id) del archivo real, tal como lo entrega kronos_list_attachments en "files".'),
      fileName: z
        .string()
        .optional()
        .describe('Modo A alternativo: nombre exacto del archivo dentro de la carpeta OneDrive de la solicitud (se resuelve el file_id automáticamente).'),
      includeContent: z
        .boolean()
        .optional()
        .describe('Modo A: si es true y el archivo pesa <= 4 MB, incluye el contenido en base64. Por defecto false (se usa download_url).'),
      ...TURN_ARGS,
    },
    async (args) =>
      withAudit(ctx, 'kronos_get_attachment', args, async () => {
        const gate = await gateFor(ctx, args);
        const filter = effectiveCompanyFilter(ctx.scope, null);

        // ---- Modo A: ARCHIVO REAL de OneDrive (requestId + fileId/fileName) ----
        if (args.attachmentRef === undefined && args.requestId !== undefined) {
          const requestId = args.requestId;
          // Validar que la solicitud pertenece al alcance de empresa.
          const reqRows = await queryReadOnly<Record<string, unknown>>(Prisma.sql`
            SELECT rg.id, rg.subject_request AS subject, rg.id_company, c.company
            FROM requests_general rg
            INNER JOIN company c ON c.id_company = rg.id_company
            WHERE rg.id = ${requestId} AND ${companyClause('rg.id_company', filter)} AND ${requestVisibilitySql(gate, 'rg')}
          `);
          const reqRow = reqRows[0];
          if (!reqRow) {
            if (gate.mode === 'requester') notVisible(gate);
            return { result: null, rows: 0 };
          }
          const docs = await restrictedDocumentsState(gate, requestId);
          if (docs.restricted && !docs.participant) notVisible(gate, RESTRICTED_DOCUMENTS);
          if (docs.restricted && args.includeContent) notVisible(gate, RESTRICTED_DOCUMENTS);

          const graph = getGraphClient();
          if (!graph) {
            throw new Error('MS Graph no está configurado en este MCP; no se puede resolver el archivo real de OneDrive.');
          }

          const folderPath = requestFolderPath(requestId);
          let file: GraphFile | null = null;

          if (args.fileId && gate.mode === 'requester') {
            // On behalf of a person: the file must be inside THIS request's folder (not any drive item).
            const files = await graph.listFolderFiles(folderPath);
            file = files.find((f) => f.id === args.fileId) ?? null;
          } else if (args.fileId) {
            file = await graph.getItemById(args.fileId);
          } else if (args.fileName) {
            const files = await graph.listFolderFiles(folderPath);
            file = files.find((f) => f.name === args.fileName) ?? null;
          } else {
            throw new Error('En modo archivo real debe indicar "fileId" o "fileName".');
          }

          if (!file) {
            if (gate.mode === 'requester') notVisible(gate);
            return { result: null, rows: 0 };
          }

          let contentBase64: string | null = null;
          let contentNote: string | undefined;
          if (args.includeContent) {
            if (file.size != null && file.size <= MAX_INLINE_BASE64_BYTES) {
              const buf = await graph.downloadContent(file.id);
              contentBase64 = buf.toString('base64');
            } else {
              contentNote = `El archivo supera el límite de ${MAX_INLINE_BASE64_BYTES} bytes para contenido inline; use download_url.`;
            }
          }

          return {
            result: {
              mode: 'onedrive_file',
              id_request: requestId,
              subject: reqRow.subject,
              id_company: reqRow.id_company,
              company: reqRow.company,
              onedrive_folder: folderPath,
              file: docs.restricted ? { ...graphFileToOutput(file), download_url: null, web_url: null } : graphFileToOutput(file),
              ...(docs.restricted ? { view_only: true, view_only_note: RESTRICTED_DOCUMENTS } : {}),
              content_available: contentBase64 != null,
              content_base64: contentBase64,
              ...(contentNote ? { content_note: contentNote } : {}),
              storage_note:
                'Archivo real obtenido de OneDrive (MS Graph). "download_url" es un enlace temporal de descarga directa (sin autenticación); expira. Para el binario también puede pedir includeContent=true en archivos pequeños.',
            },
            rows: 1,
            gate,
          };
        }

        if (args.attachmentRef === undefined) {
          throw new Error('Debe indicar "attachmentRef" (definición) o "requestId" + "fileId"/"fileName" (archivo real).');
        }

        // ---- Modo B: DEFINICIÓN del archivo requerido por el proceso ----
        const [reqStr, fileStr] = args.attachmentRef.split(':');
        const requestId = Number.parseInt(reqStr ?? '', 10);
        const idFilePc = Number.parseInt(fileStr ?? '', 10);

        // La solicitud existe y está en el alcance; el archivo requerido existe y
        // pertenece al proceso de esa solicitud. Todo en una consulta.
        // El proceso de la solicitud se resuelve por la tabla puente
        // process_category_request_general (fuente autoritativa), no por la
        // columna directa requests_general.id_process_category.
        const rows = await queryReadOnly<Record<string, unknown>>(Prisma.sql`
          SELECT rg.id AS id_request, rg.subject_request AS subject,
                 rg.url AS folder_url, rg.id_company, c.company,
                 pc.process AS process,
                 fpc.id AS id_file_process_category, fpc.file_label,
                 fpc.required, fpc.active,
                 fco.id_option AS condition_option_id,
                 pffo.option_label AS condition_option_label
          FROM requests_general rg
          INNER JOIN company c ON c.id_company = rg.id_company
          INNER JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
          LEFT JOIN process_category pc ON pc.id = pcrg.id_process_category
          INNER JOIN file_process_category fpc
            ON fpc.id = ${idFilePc} AND fpc.id_process_category = pcrg.id_process_category
          LEFT JOIN file_condition_option fco ON fco.id_file_process_category = fpc.id
          LEFT JOIN process_form_field_option pffo ON pffo.id = fco.id_option
          WHERE rg.id = ${requestId} AND ${companyClause('rg.id_company', filter)} AND ${requestVisibilitySql(gate, 'rg')}
        `);
        const row = rows[0];
        if (!row) {
          if (gate.mode === 'requester') notVisible(gate);
          return { result: null, rows: 0 };
        }

        return {
          result: {
            attachment_ref: args.attachmentRef,
            id_request: row.id_request,
            subject: row.subject,
            process: typeof row.process === 'string' ? (row.process as string).trim() : row.process,
            id_company: row.id_company,
            company: row.company,
            id_file_process_category: row.id_file_process_category,
            file_label: row.file_label,
            required: row.required,
            active: row.active,
            conditional: row.condition_option_id != null,
            condition_option: row.condition_option_id != null
              ? { id_option: row.condition_option_id, label: row.condition_option_label }
              : null,
            // Puntero resolvable al almacén real del documento.
            folder_url: row.folder_url ?? null,
            content_available: false,
            content_base64: null,
            storage_note:
              'El contenido del archivo NO se almacena en la base de datos de Kronos/SynerLink; los documentos se cargan a OneDrive/SharePoint (MS Graph). Use folder_url para localizar el documento en OneDrive/SharePoint. Este MCP no tiene acceso al almacén de archivos, por lo que no puede devolver el binario.',
          },
          rows: 1,
          gate,
        };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_upload_attachment  (ESCRITURA, MS Graph) — sube un adjunto a OneDrive
  //
  // Recuperada del respaldo de producción (index.ts.bak-del-20260806) y
  // endurecida. Replica el flujo del front-kronos: resuelve/crea la carpeta
  // determinística de la solicitud (SAPSEND/TEC/SG/Request-<id>) o del ticket
  // (SAPSEND/TEC/MA/Ticket-<id>) y sube el archivo con PUT .../content. NO
  // escribe en la base de datos; el binario vive en OneDrive. Valida SIEMPRE el
  // alcance de empresa antes de subir y NUNCA sobrescribe un archivo existente.
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_upload_attachment',
    'ESCRITURA. Sube un archivo adjunto a la carpeta OneDrive de una solicitud (kind="request": SAPSEND/TEC/SG/Request-<id>) o de un ticket (kind="ticket": SAPSEND/TEC/MA/Ticket-<id>), igual que lo hace la app SynerLink. El contenido se pasa en base64 (contentBase64, máximo 4 MB decodificado; el servidor acepta cuerpos de hasta 1 MB, así que en la práctica el archivo debe pesar menos de ~700 KB). El nombre final se sanea para OneDrive y, si se envía "label", se antepone como "Etiqueta - archivo.ext". Si ya existe un archivo con ese nombre NO se sobrescribe (error). Valida SIEMPRE que la solicitud/ticket pertenezca a una empresa del alcance de la key. Devuelve file_id, name, web_url y size del archivo creado. Verifíquelo luego con kronos_list_attachments.',
    {
      requestId: z
        .number()
        .int()
        .positive()
        .describe('id de la solicitud (requests_general.id) cuando kind="request", o del ticket (case.id_case) cuando kind="ticket".'),
      fileName: z
        .string()
        .trim()
        .min(1)
        .max(MAX_FILE_NAME_LENGTH)
        .describe('Nombre del archivo con su extensión (p.ej. "factura.pdf").'),
      contentBase64: z.string().min(1).describe('Contenido del archivo codificado en base64.'),
      label: z
        .string()
        .trim()
        .max(MAX_LABEL_LENGTH)
        .optional()
        .describe('Etiqueta opcional del documento; se antepone al nombre como "Etiqueta - archivo.ext".'),
      contentType: z
        .string()
        .trim()
        .max(127)
        .regex(MIME_TYPE_RE, 'contentType debe ser un MIME type válido (p.ej. "application/pdf").')
        .optional()
        .describe('MIME type del archivo (p.ej. "application/pdf"). Por defecto application/octet-stream.'),
      kind: z
        .enum(['request', 'ticket'])
        .default('request')
        .describe('"request" (solicitud general, carpeta SG) o "ticket" (caso de mesa de ayuda, carpeta MA).'),
    },
    async (args) =>
      withAudit(
        ctx,
        'kronos_upload_attachment',
        // El binario NO va a la bitácora de auditoría: solo su tamaño.
        { ...args, contentBase64: `<${args.contentBase64.length} caracteres base64>` },
        async () => {
          const filter = effectiveCompanyFilter(ctx.scope, null);

          // 1. Contenido: base64 estricto y tamaño acotado (antes de tocar nada).
          const buffer = decodeStrictBase64(args.contentBase64);
          if (buffer.length === 0) throw new Error('El archivo está vacío.');
          if (buffer.length > MAX_UPLOAD_BYTES) {
            throw new Error(`El archivo supera el máximo permitido de ${MAX_UPLOAD_BYTES} bytes.`);
          }

          // 2. Nombre final saneado para OneDrive.
          const rawName = args.label ? `${args.label} - ${args.fileName}` : args.fileName;
          const name = sanitizeOneDriveName(rawName);
          if (!name) {
            throw new Error('El nombre del archivo queda vacío tras sanearlo para OneDrive.');
          }

          const graph = getGraphClient();
          if (!graph) {
            throw new Error('MS Graph no está configurado en este MCP; no se puede subir el archivo a OneDrive.');
          }

          // 3. La solicitud/ticket existe y pertenece al alcance de empresa.
          let folderPath: string;
          if (args.kind === 'ticket') {
            const rows = await queryReadOnly<{ id_case: number }>(Prisma.sql`
              SELECT TOP 1 c.id_case
              FROM [case] c
              WHERE c.id_case = ${args.requestId} AND ${companyClause('c.company', filter)}
            `);
            if (!rows[0]) throw new Error('ticket inexistente o fuera de alcance');
            folderPath = ticketFolderPath(args.requestId);
          } else {
            const rows = await queryReadOnly<{ id: number }>(Prisma.sql`
              SELECT TOP 1 rg.id
              FROM requests_general rg
              WHERE rg.id = ${args.requestId} AND ${companyClause('rg.id_company', filter)}
            `);
            if (!rows[0]) throw new Error('solicitud inexistente o fuera de alcance');
            folderPath = requestFolderPath(args.requestId);
          }

          // 4. Carpeta destino (misma convención determinística del front) y subida.
          const lastSlash = folderPath.lastIndexOf('/');
          const folderId = await graph.ensureFolder(
            folderPath.slice(0, lastSlash),
            folderPath.slice(lastSlash + 1)
          );
          const contentType = args.contentType || 'application/octet-stream';
          const file = await graph.uploadFileToFolder(folderId, name, buffer, contentType);

          return {
            result: {
              kind: args.kind,
              id: args.requestId,
              onedrive_folder: folderPath,
              file_id: file.id,
              name: file.name,
              web_url: file.webUrl,
              size: file.size,
            },
            rows: 1,
          };
        }
      )
  );

  // ---------------------------------------------------------------------------
  // kronos_delete_attachment  (ESCRITURA, MS Graph + bitácora)
  //
  // REESCRITA (no quedó en ningún respaldo). Sigue el modelo de adjuntos de la
  // app (POST /api/requests-general/delete-attachment →
  // lib/orion/deleteDocument.ts), con las mismas reglas que puede cumplir un MCP
  // sin acceso a Orion:
  //   - Doble llave de la app sobre el usuario que actúa (actorUserId):
  //     administrador (role admin/super_user o subproceso
  //     /process/administration/users) Y permiso "Eliminar adjuntos"
  //     (subproceso /process/request-general/delete-attachments). Además la API
  //     key debe tener role "admin".
  //   - Justificación obligatoria (10 a 1000 caracteres), igual que la app.
  //   - El archivo debe estar en la carpeta OneDrive de la solicitud.
  //   - Documentos con flujo de firma Orion (en el bag orion_signature, en
  //     orion_document_index o con tareas de firma abiertas) se RECHAZAN: su
  //     borrado exige detener Orion y conservar la hoja de vida, y eso solo lo
  //     hace la app. Se remite al usuario a SynerLink.
  //   - Tras borrar en OneDrive (papelera), deja la misma nota de la app en la
  //     bitácora y el evento ELIMINADO en orion_document_event (si la tabla
  //     existe), todo parametrizado.
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_delete_attachment',
    'ESCRITURA. Elimina un adjunto de la carpeta OneDrive de una solicitud general (SAPSEND/TEC/SG/Request-<id>), con las mismas reglas de la app SynerLink: el usuario que actúa (actorUserId) debe ser administrador Y tener el permiso "Eliminar adjuntos"; la API key debe ser admin; la justificación es obligatoria (10 a 1000 caracteres); el file_id debe pertenecer a la carpeta de esa solicitud (use kronos_list_attachments). NO elimina documentos con flujo de firma en Orion (firmados, en firma o en borrador): esos deben eliminarse desde SynerLink. Deja una nota en la bitácora con la justificación. Valida SIEMPRE el alcance de empresa.',
    {
      requestId: z.number().int().positive().describe('requests_general.id de la solicitud dueña del adjunto.'),
      fileId: z
        .string()
        .trim()
        .regex(ONEDRIVE_ITEM_ID_RE, 'fileId debe ser un id de OneDrive válido (file_id de kronos_list_attachments).')
        .describe('file_id (driveItem id) del archivo, tal como lo entrega kronos_list_attachments en "files".'),
      justification: z
        .string()
        .trim()
        .min(DELETE_JUSTIFICATION_MIN, `La justificación debe tener al menos ${DELETE_JUSTIFICATION_MIN} caracteres.`)
        .max(DELETE_JUSTIFICATION_MAX, `La justificación no puede superar ${DELETE_JUSTIFICATION_MAX} caracteres.`)
        .describe('Motivo de la eliminación (obligatorio). Queda en la bitácora de la solicitud.'),
      actorUserId: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .describe('user.id de la persona que ordena la eliminación (kronos_list_users). Debe ser administrador y tener el permiso "Eliminar adjuntos".'),
    },
    async (args) =>
      withAudit(ctx, 'kronos_delete_attachment', args, async () => {
        // 0. Solo keys admin pueden borrar.
        if (ctx.scope.role !== 'admin') {
          throw new Error('Esta API key no tiene permiso para eliminar adjuntos (se requiere role "admin").');
        }
        const filter = effectiveCompanyFilter(ctx.scope, null);

        // 1. La solicitud existe y pertenece al alcance.
        const reqRows = await queryReadOnly<{ id: number; id_company: number }>(Prisma.sql`
          SELECT TOP 1 rg.id, rg.id_company
          FROM requests_general rg
          WHERE rg.id = ${args.requestId} AND ${companyClause('rg.id_company', filter)}
        `);
        if (!reqRows[0]) throw new Error('solicitud inexistente o fuera de alcance');

        // 2. Doble llave de la app sobre el usuario que actúa.
        const actorRows = await queryReadOnly<{
          id: string;
          name: string | null;
          email: string | null;
          is_admin: number;
          can_delete: number;
        }>(Prisma.sql`
          SELECT TOP 1 u.id, u.name, u.email,
            CASE WHEN LOWER(LTRIM(RTRIM(ISNULL(u.role, N'')))) IN (N'admin', N'super_user')
                   OR EXISTS (
                     SELECT 1 FROM subprocess_user_company suc
                     INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
                     INNER JOIN subprocess s ON s.id_subprocess = suc.id_subprocess
                     WHERE cu.id_user = u.id
                       AND LOWER(LTRIM(RTRIM(ISNULL(s.subprocess_url, N'')))) = ${ADMIN_USERS_SUBPROCESS_URL}
                   )
                 THEN 1 ELSE 0 END AS is_admin,
            CASE WHEN EXISTS (
                     SELECT 1 FROM subprocess_user_company suc
                     INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
                     INNER JOIN subprocess s ON s.id_subprocess = suc.id_subprocess
                     WHERE cu.id_user = u.id
                       AND (
                         LOWER(LTRIM(RTRIM(ISNULL(s.subprocess_url, N'')))) = ${DELETE_ATTACHMENTS_SUBPROCESS_URL}
                         OR LOWER(LTRIM(RTRIM(ISNULL(s.subprocess, N'')))) LIKE ${'%' + DELETE_ATTACHMENTS_SUBPROCESS_NAME + '%'}
                       )
                   )
                 THEN 1 ELSE 0 END AS can_delete
          FROM [user] u
          WHERE u.id = ${args.actorUserId} AND u.isActive = 1
        `);
        const actor = actorRows[0];
        if (!actor) throw new Error('usuario que ordena la eliminación inexistente o inactivo');
        const isAdmin = Number(actor.is_admin) === 1;
        const canDelete = Number(actor.can_delete) === 1;
        if (!isAdmin || !canDelete) {
          throw new Error(
            !isAdmin && !canDelete
              ? 'Para eliminar documentos debe ser administrador y tener el permiso “Eliminar adjuntos”.'
              : !isAdmin
                ? 'Solo los administradores pueden eliminar documentos de la solicitud.'
                : 'Le falta el permiso “Eliminar adjuntos”.'
          );
        }

        // 3. Documentos con flujo de firma Orion: solo desde la app.
        const orionRows = await queryReadOnly<{ in_bag: number; open_tasks: number }>(Prisma.sql`
          SELECT
            (SELECT COUNT(1)
               FROM process_category_request_general pcr
               INNER JOIN process_form_field pff ON pff.id_process_category = pcr.id_process_category
               INNER JOIN request_form_value rfv
                 ON rfv.id_form_field = pff.id AND rfv.id_request_general = pcr.id_request_general
              WHERE pcr.id_request_general = ${args.requestId}
                AND pff.field_type = ${ORION_SIGNATURE_FIELD_TYPE}
                AND CHARINDEX(${args.fileId}, ISNULL(rfv.value_text, N'')) > 0) AS in_bag,
            (SELECT COUNT(1)
               FROM task_request_general trg
              WHERE trg.id_request_general = ${args.requestId}
                AND trg.id_status NOT IN (2, 3)
                AND (CHARINDEX(${'[orionFile:' + args.fileId + ']'}, ISNULL(trg.resolution, N'')) > 0
                  OR CHARINDEX(${'[orionReviewFile:' + args.fileId + ']'}, ISNULL(trg.resolution, N'')) > 0)) AS open_tasks
        `);
        let indexed = 0;
        try {
          const idx = await queryReadOnly<{ n: number }>(Prisma.sql`
            SELECT COUNT(1) AS n FROM orion_document_index
            WHERE id_request = ${args.requestId} AND file_id = ${args.fileId}
          `);
          indexed = Number(idx[0]?.n ?? 0);
        } catch (err) {
          if (!isMissingTableError(err)) throw err;
        }
        const orion = orionRows[0];
        if (Number(orion?.in_bag ?? 0) > 0 || Number(orion?.open_tasks ?? 0) > 0 || indexed > 0) {
          throw new Error(
            'El documento tiene flujo de firma en Orion; elimínelo desde SynerLink (la app detiene el flujo y conserva la hoja de vida).'
          );
        }

        // 4. El archivo pertenece EXACTAMENTE a la carpeta de esta solicitud.
        const graph = getGraphClient();
        if (!graph) {
          throw new Error('MS Graph no está configurado en este MCP; no se puede eliminar el archivo de OneDrive.');
        }
        const folderPath = requestFolderPath(args.requestId);
        const files = await graph.listFolderFiles(folderPath);
        const file = files.find((f) => f.id === args.fileId);
        if (!file) throw new Error('El documento no pertenece a esta solicitud o ya no existe.');

        // 5. Borrado en OneDrive (va a la papelera del drive).
        await graph.deleteItem(file.id);

        // 6. Rastro en la bitácora (mismo texto de la app) y en la hoja de vida.
        const actorDisplay = actor.name ? `${actor.name} (${actor.email ?? ''})` : actor.email ?? actor.id;
        const noteText = `🗑️ Documento eliminado: ${file.name} — por ${actorDisplay} vía MCP (${ctx.scope.agent}) — Justificación: ${args.justification}`;
        let noteId: number | null = null;
        let traceError: string | undefined;
        try {
          noteId = await executeWrite(async (tx: TxClient) => {
            const inserted = await tx.$queryRaw<{ id_note: number }[]>(Prisma.sql`
              INSERT INTO notes (note, id_request, created_by)
              OUTPUT INSERTED.id_note
              VALUES (${noteText}, ${args.requestId}, ${actor.id})
            `);
            return inserted[0]?.id_note ?? null;
          });
        } catch (err) {
          traceError = `El archivo se eliminó, pero no se pudo registrar la nota: ${(err as Error).message}`;
        }
        try {
          await executeWrite(async (tx: TxClient) =>
            tx.$executeRaw(Prisma.sql`
              INSERT INTO orion_document_event
                (id_request, file_id, orion_document_id, version_label, event_type, actor_email, actor_name, detail)
              VALUES
                (${args.requestId}, ${file.id}, ${null}, ${null}, ${'ELIMINADO'},
                 ${(actor.email ?? '').trim().toLowerCase() || null}, ${actor.name ?? null},
                 ${`Documento eliminado por ${actorDisplay} vía MCP (estado previo: sin flujo). Justificación: ${args.justification}`})
            `)
          );
        } catch (err) {
          // La hoja de vida es trazabilidad complementaria: no revierte el borrado.
          if (!isMissingTableError(err)) {
            traceError = traceError ?? `El archivo se eliminó, pero no se registró el evento en la hoja de vida: ${(err as Error).message}`;
          }
        }

        return {
          result: {
            id_request: args.requestId,
            file_id: file.id,
            name: file.name,
            onedrive_folder: folderPath,
            onedrive_deleted: true,
            id_note: noteId,
            ...(traceError ? { warning: traceError } : {}),
          },
          rows: 1,
        };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_get_process_fields  (LECTURA) — definición del formulario dinámico
  // (recuperada del respaldo de producción)
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_get_process_fields',
    'Lectura. Devuelve la DEFINICIÓN del formulario dinámico de un proceso: los campos activos (id, field_label, field_type, required, display_order), sus opciones (para campos tipo "select", con id_request_type/id_request_subtype) y las condiciones de visibilidad (field_condition_option). Indique el proceso con "processId" (process_category.id) o deje que se resuelva a partir de una solicitud con "requestId" (tabla puente process_category_request_general). Respeta SIEMPRE el alcance de empresa. Úsela antes de kronos_set_request_fields para saber qué campos y opciones existen.',
    {
      processId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('process_category.id del proceso cuyo formulario se describe.'),
      requestId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('requests_general.id; si se pasa sin processId, se resuelve el proceso de esa solicitud.'),
    },
    async (args) =>
      withAudit(ctx, 'kronos_get_process_fields', args, async () => {
        if (args.processId === undefined && args.requestId === undefined) {
          throw new Error('Debe indicar "processId" o "requestId".');
        }
        const filter = effectiveCompanyFilter(ctx.scope, null);

        // Resolver el id_process_category respetando el alcance de empresa.
        let idProcessCategory: number;
        if (args.processId !== undefined) {
          // Con alcance restringido, el proceso debe estar habilitado para alguna
          // empresa del alcance (company_category_request).
          if (filter.applyFilter) {
            const ok = await queryReadOnly<{ ok: number }>(Prisma.sql`
              SELECT TOP 1 1 AS ok
              FROM process_category pc
              INNER JOIN company_category_request ccr ON ccr.id_category_request = pc.id_category_request
              WHERE pc.id = ${args.processId} AND ${companyClause('ccr.id_company', filter)}
            `);
            if (!ok[0]) return { result: null, rows: 0 };
          }
          idProcessCategory = args.processId;
        } else {
          const rows = await queryReadOnly<{ id_process_category: number | null }>(Prisma.sql`
            SELECT TOP 1 pcrg.id_process_category
            FROM requests_general rg
            INNER JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
            WHERE rg.id = ${args.requestId} AND ${companyClause('rg.id_company', filter)}
          `);
          const resolved = rows[0]?.id_process_category ?? null;
          if (resolved === null) return { result: null, rows: 0 };
          idProcessCategory = resolved;
        }

        // Campos activos del proceso.
        const fields = await queryReadOnly<Record<string, unknown>>(Prisma.sql`
          SELECT id, field_label, field_type, required, display_order
          FROM process_form_field
          WHERE active = 1 AND id_process_category = ${idProcessCategory}
          ORDER BY ISNULL(display_order, 2147483647), id
        `);
        if (fields.length === 0) {
          return { result: { id_process_category: idProcessCategory, fields: [] }, rows: 0 };
        }
        const fieldIds = fields.map((f) => f.id as number);

        // Opciones (solo campos tipo select) y condiciones de visibilidad.
        const options = await queryReadOnly<Record<string, unknown>>(Prisma.sql`
          SELECT id, id_form_field, option_label, display_order, id_request_type, id_request_subtype
          FROM process_form_field_option
          WHERE active = 1 AND id_form_field IN (${Prisma.join(fieldIds)})
          ORDER BY id_form_field, ISNULL(display_order, 2147483647), id
        `);
        const conditions = await queryReadOnly<Record<string, unknown>>(Prisma.sql`
          SELECT id, id_form_field, id_option
          FROM field_condition_option
          WHERE id_form_field IN (${Prisma.join(fieldIds)})
        `);

        const optByField = new Map<number, Record<string, unknown>[]>();
        for (const o of options) {
          const k = o.id_form_field as number;
          if (!optByField.has(k)) optByField.set(k, []);
          optByField.get(k)!.push({
            id: o.id,
            option_label: typeof o.option_label === 'string' ? (o.option_label as string).trim() : o.option_label,
            display_order: o.display_order,
            id_request_type: o.id_request_type,
            id_request_subtype: o.id_request_subtype,
          });
        }
        const condByField = new Map<number, Record<string, unknown>[]>();
        for (const c of conditions) {
          const k = c.id_form_field as number;
          if (!condByField.has(k)) condByField.set(k, []);
          condByField.get(k)!.push({ id: c.id, id_option: c.id_option });
        }

        const out = fields.map((f) => ({
          id: f.id,
          field_label: typeof f.field_label === 'string' ? (f.field_label as string).trim() : f.field_label,
          field_type: f.field_type,
          required: f.required,
          display_order: f.display_order,
          options: optByField.get(f.id as number) ?? [],
          conditions: condByField.get(f.id as number) ?? [],
        }));

        return { result: { id_process_category: idProcessCategory, fields: out }, rows: out.length };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_get_request_fields  (LECTURA) — valores diligenciados de una solicitud
  // (recuperada del respaldo de producción)
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_get_request_fields',
    'Lectura. Devuelve los valores YA diligenciados del formulario dinámico de una solicitud (request_form_value), con la etiqueta del campo (field_label) y, si es tipo select, la etiqueta de la opción elegida (option_label). Respeta SIEMPRE el alcance de empresa. Útil para verificar lo que dejó kronos_set_request_fields.',
    {
      requestId: z.number().int().positive().describe('requests_general.id de la solicitud.'),
      ...TURN_ARGS,
    },
    async (args) =>
      withAudit(ctx, 'kronos_get_request_fields', args, async () => {
        const gate = await gateFor(ctx, args);
        const filter = effectiveCompanyFilter(ctx.scope, null);

        // La solicitud existe y está en el alcance.
        const reqRows = await queryReadOnly<{ id: number }>(Prisma.sql`
          SELECT TOP 1 rg.id
          FROM requests_general rg
          WHERE rg.id = ${args.requestId} AND ${companyClause('rg.id_company', filter)} AND ${requestVisibilitySql(gate, 'rg')}
        `);
        if (!reqRows[0]) {
          if (gate.mode === 'requester') notVisible(gate);
          return { result: null, rows: 0 };
        }

        const values = await queryReadOnly<Record<string, unknown>>(Prisma.sql`
          SELECT rfv.id, rfv.id_form_field, ff.field_label, ff.field_type,
                 rfv.id_option, o.option_label, rfv.value_text
          FROM request_form_value rfv
          INNER JOIN process_form_field ff ON ff.id = rfv.id_form_field
          LEFT JOIN process_form_field_option o ON o.id = rfv.id_option
          WHERE rfv.id_request_general = ${args.requestId}
          ORDER BY ISNULL(ff.display_order, 2147483647), ff.id
        `);
        for (const v of values) {
          if (typeof v.field_label === 'string') v.field_label = (v.field_label as string).trim();
          if (typeof v.option_label === 'string') v.option_label = (v.option_label as string).trim();
        }
        return { result: { id_request: args.requestId, values }, rows: values.length, gate };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_set_request_fields  (ESCRITURA, DB) — UPSERT del formulario dinámico
  //
  // Recuperada del respaldo de producción y endurecida con las reglas de la app
  // (POST /api/requests-general/update-form-values): no se edita una solicitud
  // cerrada (status_req 2/3) y un campo ya diligenciado solo se cambia si está
  // marcado editable=1. Además NUNCA toca campos de firma Orion
  // (field_type orion_signature): ese estado lo gestiona solo la app.
  // Mapeo del front-kronos: campo "select" -> id_option; el resto (texto/número/
  // fecha/socio de negocio) -> value_text. Transaccional, parametrizado,
  // validado por alcance y coherencia, y auditado.
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_set_request_fields',
    'ESCRITURA. Diligencia (UPSERT) los valores del formulario dinámico de una solicitud en request_form_value. Cada valor lleva id_field (process_form_field.id) y, según el tipo del campo, id_option (campos tipo "select") o value_text (el resto: texto/número/fecha/socio de negocio). Valida que la solicitud esté en el alcance y abierta, que cada campo pertenezca al proceso de la solicitud y que cada opción pertenezca a su campo. Si ya existe valor para (solicitud, campo) lo ACTUALIZA solo si el campo es editable; si no, lo INSERTA. Si el campo define a quién va la tarea abierta, la tarea pasa de inmediato al nuevo responsable (rerouted en el resultado). No permite modificar campos de firma Orion. Transaccional y auditada. Use kronos_get_process_fields para conocer los campos/opciones válidos y kronos_get_request_fields para verificar el resultado.',
    {
      requestId: z.number().int().positive().describe('requests_general.id de la solicitud a diligenciar.'),
      values: z
        .array(
          z.object({
            id_field: z.number().int().positive().describe('process_form_field.id del campo a diligenciar.'),
            id_option: z
              .number()
              .int()
              .positive()
              .optional()
              .describe('process_form_field_option.id (obligatorio en campos tipo "select").'),
            value_text: z
              .string()
              .max(MAX_FORM_VALUE_LENGTH)
              .optional()
              .describe('Valor de texto (campos no-select: texto, número, fecha, socio de negocio).'),
          })
        )
        .min(1)
        .max(MAX_FORM_VALUES)
        .describe('Lista de valores a diligenciar (al menos uno).'),
    },
    async (args) =>
      withAudit(ctx, 'kronos_set_request_fields', args, async () => {
        const filter = effectiveCompanyFilter(ctx.scope, null);
        const scopeClause = companyClause('rg.id_company', filter);

        const ids = args.values.map((v) => v.id_field);
        if (new Set(ids).size !== ids.length) {
          throw new Error('Hay campos repetidos en "values"; envíe cada id_field una sola vez.');
        }

        const result = await executeWrite(async (tx: TxClient) => {
          // 1. La solicitud existe, está en el alcance, está abierta y tiene
          //    proceso asignado (tabla puente, fuente autoritativa).
          const reqRows = await tx.$queryRaw<{ id_process_category: number | null; status_req: number | null }[]>(Prisma.sql`
            SELECT TOP 1 pcrg.id_process_category, rg.status_req
            FROM requests_general rg
            INNER JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
            WHERE rg.id = ${args.requestId} AND ${scopeClause}
          `);
          const idProcessCategory = reqRows[0]?.id_process_category ?? null;
          if (idProcessCategory === null) {
            throw new Error('solicitud inexistente, fuera de alcance o sin proceso asignado');
          }
          const statusReq = Number(reqRows[0]?.status_req);
          if (statusReq === 2 || statusReq === 3) {
            throw new Error('La solicitud está cerrada; sus campos ya no se pueden editar');
          }

          // 2. Campos válidos (activos) del proceso, con su tipo y si son editables.
          const fieldRows = await tx.$queryRaw<{ id: number; field_type: string | null; editable: number | boolean | null; edit_scope: string | null }[]>(Prisma.sql`
            SELECT id, field_type, editable, edit_scope FROM process_form_field
            WHERE id_process_category = ${idProcessCategory} AND active = 1
          `);
          const fieldInfo = new Map<number, { type: string; editable: boolean; reviewer: boolean }>();
          for (const f of fieldRows) {
            fieldInfo.set(f.id, {
              type: (f.field_type || '').trim(),
              editable: f.editable === true || Number(f.editable) === 1,
              reviewer: f.edit_scope === 'reviewer',
            });
          }

          // Valores ya existentes (para aplicar la regla de editable).
          const existingRows = await tx.$queryRaw<{ id_form_field: number }[]>(Prisma.sql`
            SELECT id_form_field FROM request_form_value
            WHERE id_request_general = ${args.requestId} AND id_form_field IN (${Prisma.join(ids)})
          `);
          const existing = new Set(existingRows.map((r) => r.id_form_field));

          // 3. Validar TODO antes de escribir nada.
          const plan: { idField: number; idOption: number | null; valueText: string | null; update: boolean }[] = [];
          for (const v of args.values) {
            const info = fieldInfo.get(v.id_field);
            if (info === undefined) {
              throw new Error(`el campo ${v.id_field} no pertenece al proceso de la solicitud o no está activo`);
            }
            if (info.type === ORION_SIGNATURE_FIELD_TYPE) {
              throw new Error(`el campo ${v.id_field} es de firma Orion y solo lo gestiona la app`);
            }
            const update = existing.has(v.id_field);
            if (update && !info.editable) {
              throw new Error(`el campo ${v.id_field} ya está diligenciado y no está marcado como editable durante el proceso`);
            }
            // Scope 'reviewer': on the MCP side, only AI agents (lib/workflow/fieldEditScope.ts).
            if (update && info.reviewer && !ctx.scope.agentCode) {
              throw new Error(`el campo ${v.id_field} solo lo puede cambiar un agente o quien tiene una tarea abierta en la solicitud`);
            }

            let idOption: number | null = null;
            let valueText: string | null = null;
            if (info.type === 'select') {
              if (v.id_option === undefined) {
                throw new Error(`el campo ${v.id_field} es de tipo "select" y requiere id_option`);
              }
              const okOpt = await tx.$queryRaw<{ ok: number }[]>(Prisma.sql`
                SELECT TOP 1 1 AS ok FROM process_form_field_option
                WHERE id = ${v.id_option} AND id_form_field = ${v.id_field} AND active = 1
              `);
              if (okOpt.length === 0) {
                throw new Error(`la opción ${v.id_option} no pertenece al campo ${v.id_field}`);
              }
              idOption = v.id_option;
            } else {
              if (v.value_text === undefined) {
                throw new Error(`el campo ${v.id_field} (tipo "${info.type}") requiere value_text`);
              }
              valueText = String(v.value_text);
            }
            plan.push({ idField: v.id_field, idOption, valueText, update });
          }

          // 4. UPSERT en request_form_value (clave lógica id_request_general + id_form_field).
          let updated = 0;
          let inserted = 0;
          for (const p of plan) {
            if (p.update) {
              await tx.$executeRaw(Prisma.sql`
                UPDATE request_form_value
                SET id_option = ${p.idOption}, value_text = ${p.valueText}
                WHERE id_request_general = ${args.requestId} AND id_form_field = ${p.idField}
              `);
              updated += 1;
            } else {
              await tx.$executeRaw(Prisma.sql`
                INSERT INTO request_form_value (id_request_general, id_form_field, id_option, value_text)
                VALUES (${args.requestId}, ${p.idField}, ${p.idOption}, ${p.valueText})
              `);
              inserted += 1;
            }
          }

          // 5. Reviewer fields that route tasks: the open task moves to the right assignee now.
          const rerouted = await rerouteConditionalTasks(
            tx,
            args.requestId,
            plan.filter((p) => fieldInfo.get(p.idField)?.reviewer).map((p) => p.idField)
          );

          return {
            id_request: args.requestId,
            id_process_category: idProcessCategory,
            updated,
            inserted,
            ...(rerouted.length ? { rerouted } : {}),
          };
        });

        return { result, rows: result.updated + result.inserted };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_list_tickets  (case)
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_list_tickets',
    'Lista tickets/casos de mesa de ayuda. Filtra SIEMPRE por las empresas del alcance. Permite filtrar por técnico/responsable asignado con technicianId y por solicitante con requesterId (user.id) o requesterEmail; expone las columnas "technician"/"technician_id". Paginada.',
    {
      companyId: z.number().int().optional(),
      status: z.number().int().optional().describe('id_status_case'),
      priority: z.string().optional(),
      technicianId: z
        .string()
        .optional()
        .describe('Filtra casos donde este usuario (user.id) es el TÉCNICO/responsable asignado.'),
      requesterId: z
        .string()
        .optional()
        .describe(
          'Filtra casos cuyo solicitante registrado es este usuario (user.id). Casos antiguos donde el solicitante solo aparece en el asunto pueden no coincidir; en ese caso use kronos_search.'
        ),
      requesterEmail: z
        .string()
        .trim()
        .email()
        .max(255)
        .optional()
        .describe(
          'Filtra casos por correo del solicitante: el correo de contacto del caso o el del usuario solicitante registrado (sin distinguir mayúsculas).'
        ),
      limit: z.number().int().optional(),
      offset: z.number().int().optional(),
      ...TURN_ARGS,
    },
    async (args) =>
      withAudit(ctx, 'kronos_list_tickets', args, async () => {
        const gate = await gateFor(ctx, args);
        const filter = effectiveCompanyFilter(ctx.scope, args.companyId ?? null);
        const limit = clampLimit(ctx, args.limit);
        const offset = clampOffset(args.offset);

        const where: Prisma.Sql[] = [companyClause('c.company', filter)];
        if (gate.mode === 'requester') where.push(ticketVisibilitySql(gate, 'c'));
        if (args.status !== undefined) where.push(Prisma.sql`c.id_status_case = ${args.status}`);
        if (args.priority !== undefined) where.push(Prisma.sql`c.priority = ${args.priority}`);
        if (args.technicianId !== undefined) where.push(Prisma.sql`ut.id = ${args.technicianId}`);
        // [case].requester stores the requester's id_company_user (legacy rows may hold a user.id).
        if (args.requesterId !== undefined) {
          where.push(Prisma.sql`EXISTS (
            SELECT 1 FROM [user] rq
            LEFT JOIN company_user rqcu ON rqcu.id_user = rq.id
            WHERE rq.id = ${args.requesterId}
              AND (CAST(c.requester AS NVARCHAR(255)) = rq.id
                   OR TRY_CAST(c.requester AS INT) = rqcu.id_company_user)
          )`);
        }
        if (args.requesterEmail !== undefined) {
          const email = normalizeEmail(args.requesterEmail);
          where.push(Prisma.sql`(
            LOWER(LTRIM(RTRIM(c.email))) = ${email}
            OR EXISTS (
              SELECT 1 FROM [user] rq
              LEFT JOIN company_user rqcu ON rqcu.id_user = rq.id
              WHERE LOWER(LTRIM(RTRIM(rq.email))) = ${email}
                AND (CAST(c.requester AS NVARCHAR(255)) = rq.id
                     OR TRY_CAST(c.requester AS INT) = rqcu.id_company_user)
            )
          )`);
        }
        const whereSql = Prisma.join(where, ' AND ');

        const rows = await queryReadOnly<unknown>(Prisma.sql`
          SELECT c.id_case, c.subject_case, c.[description], c.priority, c.case_type,
                 sc.status, d.department, c.requester, ut.name AS technician, ut.id AS technician_id,
                 co.id_company, co.company,
                 c.creation_date, c.end_date, c.resolution, c.place
          FROM [case] c
          INNER JOIN status_case sc ON sc.id_status_case = c.id_status_case
          INNER JOIN department d ON d.id_department = c.id_department
          LEFT JOIN subprocess_user_company suc ON suc.id_subprocess_user_company = c.id_technical
          LEFT JOIN company_user cu ON cu.id_company_user = suc.id_company_user
          LEFT JOIN [user] ut ON ut.id = cu.id_user
          LEFT JOIN company co ON co.id_company = c.company
          WHERE ${whereSql}
          ORDER BY c.id_case DESC
          OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY
        `);
        return { result: { count: rows.length, limit, offset, data: rows }, rows: rows.length, gate };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_get_ticket
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_get_ticket',
    'Obtiene un ticket/caso por id, con sus categorías y notas. Solo si pertenece al alcance.',
    { id: z.number().int().describe('id_case'), ...TURN_ARGS },
    async (args) =>
      withAudit(ctx, 'kronos_get_ticket', args, async () => {
        const gate = await gateFor(ctx, args);
        const filter = effectiveCompanyFilter(ctx.scope, null);
        const rows = await queryReadOnly<Record<string, unknown>>(Prisma.sql`
          SELECT c.id_case, c.subject_case, c.[description], c.priority, c.case_type,
                 sc.status, d.department, c.requester, ut.name AS technician, ut.id AS technician_id,
                 co.id_company, co.company,
                 c.creation_date, c.end_date, c.resolution, c.place
          FROM [case] c
          INNER JOIN status_case sc ON sc.id_status_case = c.id_status_case
          INNER JOIN department d ON d.id_department = c.id_department
          LEFT JOIN subprocess_user_company suc ON suc.id_subprocess_user_company = c.id_technical
          LEFT JOIN company_user cu ON cu.id_company_user = suc.id_company_user
          LEFT JOIN [user] ut ON ut.id = cu.id_user
          LEFT JOIN company co ON co.id_company = c.company
          WHERE c.id_case = ${args.id} AND ${companyClause('c.company', filter)} AND ${ticketVisibilitySql(gate, 'c')}
        `);

        const ticket = rows[0] ?? null;
        if (!ticket) {
          if (gate.mode === 'requester') notVisible(gate);
          return { result: null, rows: 0 };
        }

        // Notas asociadas (solo tras confirmar el alcance del caso).
        const notes = await queryReadOnly<unknown>(Prisma.sql`
          SELECT n.id_note, n.note FROM notes n WHERE n.id_case = ${args.id} ORDER BY n.id_note DESC
        `);
        return { result: { ...ticket, notes }, rows: 1, gate };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_list_processes  (catálogo global, Prisma)
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_list_processes',
    'Lista procesos y sus subprocesos (catálogo global). Paginada.',
    { limit: z.number().int().optional(), offset: z.number().int().optional() },
    async (args) =>
      withAudit(ctx, 'kronos_list_processes', args, async () => {
        const take = clampLimit(ctx, args.limit);
        const skip = clampOffset(args.offset);
        const data = await prisma.process.findMany({
          take,
          skip,
          orderBy: { id_process: 'asc' },
          include: {
            subprocesses: {
              select: { id_subprocess: true, subprocess: true, subprocess_url: true },
            },
          },
        });
        return { result: { count: data.length, limit: take, offset: skip, data }, rows: data.length };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_list_activities
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_list_activities',
    'Lista actividades (catálogo global). Paginada.',
    { limit: z.number().int().optional(), offset: z.number().int().optional() },
    async (args) =>
      withAudit(ctx, 'kronos_list_activities', args, async () => {
        const take = clampLimit(ctx, args.limit);
        const skip = clampOffset(args.offset);
        const data = await prisma.activity.findMany({
          take,
          skip,
          orderBy: { id_activity: 'asc' },
          select: { id_activity: true, activity: true, id_subcategory: true },
        });
        return { result: { count: data.length, limit: take, offset: skip, data }, rows: data.length };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_list_departments
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_list_departments',
    'Lista departamentos (catálogo global).',
    { limit: z.number().int().optional(), offset: z.number().int().optional() },
    async (args) =>
      withAudit(ctx, 'kronos_list_departments', args, async () => {
        const take = clampLimit(ctx, args.limit);
        const skip = clampOffset(args.offset);
        const data = await prisma.department.findMany({
          take,
          skip,
          orderBy: { department: 'asc' },
        });
        return { result: { count: data.length, limit: take, offset: skip, data }, rows: data.length };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_list_categories
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_list_categories',
    'Lista categorías y subcategorías (catálogo global).',
    { limit: z.number().int().optional(), offset: z.number().int().optional() },
    async (args) =>
      withAudit(ctx, 'kronos_list_categories', args, async () => {
        const take = clampLimit(ctx, args.limit);
        const skip = clampOffset(args.offset);
        const data = await prisma.category.findMany({
          take,
          skip,
          orderBy: { category: 'asc' },
          include: {
            subcategories: { select: { id_subcategory: true, subcategory: true } },
          },
        });
        return { result: { count: data.length, limit: take, offset: skip, data }, rows: data.length };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_list_process_categories  (catálogo de workflows de solicitudes)
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_list_process_categories',
    'Lista las CATEGORÍAS DE PROCESO (workflows) de solicitudes, con su descripción de qué hace cada una. Filtra por las empresas del alcance. Úsala para ASESORAR sobre qué proceso elegir y para obtener el id_process_category válido al crear una solicitud con kronos_create_request.',
    {
      companyId: z.number().int().optional().describe('Empresa a acotar; se interseca con el alcance de la key.'),
      onlyActive: z.boolean().optional().describe('Si es true, solo procesos activos (pc.active = 1).'),
      limit: z.number().int().optional(),
      offset: z.number().int().optional(),
    },
    async (args) =>
      withAudit(ctx, 'kronos_list_process_categories', args, async () => {
        const take = clampLimit(ctx, args.limit);
        const skip = clampOffset(args.offset);
        const filter = effectiveCompanyFilter(ctx.scope, args.companyId ?? null);
        const activeClause = args.onlyActive ? Prisma.sql`AND pc.active = 1` : Prisma.empty;
        const data = await queryReadOnly<unknown>(Prisma.sql`
          SELECT pc.id AS id_process_category, pc.process AS name, pc.description,
                 pc.active, ccr.id_company, co.company
          FROM process_category pc
          INNER JOIN company_category_request ccr ON ccr.id_category_request = pc.id_category_request
          INNER JOIN company co ON co.id_company = ccr.id_company
          WHERE ${companyClause('ccr.id_company', filter)} ${activeClause}
          ORDER BY co.company, pc.process
          OFFSET ${skip} ROWS FETCH NEXT ${take} ROWS ONLY
        `);
        return { result: { count: data.length, limit: take, offset: skip, data }, rows: data.length };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_list_users  (filtrados por empresa, sin campos sensibles)
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_list_users',
    'Lista usuarios de las empresas del alcance. Excluye password y tokens. Paginada.',
    {
      companyId: z.number().int().optional(),
      limit: z.number().int().optional(),
      offset: z.number().int().optional(),
      ...TURN_ARGS,
    },
    async (args) =>
      withAudit(ctx, 'kronos_list_users', args, async () => {
        const gate = await gateFor(ctx, args);
        const filter = effectiveCompanyFilter(ctx.scope, args.companyId ?? null);
        const take = clampLimit(ctx, args.limit);
        const skip = clampOffset(args.offset);

        // Filtro de empresa vía relación companyUsers -> id_company. Para keys
        // admin sin acotar (applyFilter=false) NO se restringe por empresa.
        const where = filter.applyFilter
          ? { companyUsers: { some: { id_company: { in: filter.companyIds } } } }
          : {};
        const data = await prisma.user.findMany({
          take,
          skip,
          where,
          select: USER_SAFE_SELECT,
          orderBy: { name: 'asc' },
        });
        // On behalf of a person: never third parties' ID numbers or phones (Ley 1581).
        const out =
          gate.mode === 'requester'
            ? data.map((u) => {
                const { identification: _id, phone: _phone, ...rest } = u as Record<string, unknown>;
                void _id;
                void _phone;
                return rest;
              })
            : data;
        return { result: { count: out.length, limit: take, offset: skip, data: out }, rows: out.length, gate };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_search  (solicitudes + tickets, con texto/fechas/estado)
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_search',
    'Búsqueda paginada sobre solicitudes y/o tickets con filtros de texto, fechas y estado. Siempre dentro del alcance de empresa de la key.',
    {
      entity: z
        .enum(['requests', 'tickets', 'all'])
        .default('all')
        .describe('Qué buscar: solicitudes, tickets o ambos.'),
      text: z.string().optional().describe('Texto a buscar en asunto/descripción.'),
      companyId: z.number().int().optional(),
      status: z.number().int().optional(),
      dateFrom: z.string().optional().describe('Fecha inicial YYYY-MM-DD (created_at/creation_date).'),
      dateTo: z.string().optional().describe('Fecha final YYYY-MM-DD.'),
      limit: z.number().int().optional(),
      offset: z.number().int().optional(),
      ...TURN_ARGS,
    },
    async (args) =>
      withAudit(ctx, 'kronos_search', args, async () => {
        const gate = await gateFor(ctx, args);
        const filter = effectiveCompanyFilter(ctx.scope, args.companyId ?? null);
        const limit = clampLimit(ctx, args.limit);
        const offset = clampOffset(args.offset);
        const text = args.text ? `%${args.text}%` : null;
        const dateFrom = args.dateFrom ? new Date(args.dateFrom) : null;
        const dateTo = args.dateTo ? new Date(`${args.dateTo}T23:59:59`) : null;

        const out: Record<string, unknown> = {};

        if (args.entity === 'requests' || args.entity === 'all') {
          const where: Prisma.Sql[] = [companyClause('rg.id_company', filter)];
          if (gate.mode === 'requester') where.push(requestVisibilitySql(gate, 'rg'));
          if (args.status !== undefined) where.push(Prisma.sql`rg.status_req = ${args.status}`);
          if (text)
            where.push(
              Prisma.sql`(rg.subject_request LIKE ${text} OR rg.[description] LIKE ${text})`
            );
          if (dateFrom) where.push(Prisma.sql`rg.created_at >= ${dateFrom}`);
          if (dateTo) where.push(Prisma.sql`rg.created_at <= ${dateTo}`);
          const whereSql = Prisma.join(where, ' AND ');
          out.requests = await queryReadOnly<unknown>(Prisma.sql`
            SELECT rg.id, rg.subject_request AS subject, rg.status_req AS id_status,
                   rg.id_company, rg.created_at
            FROM requests_general rg
            WHERE ${whereSql}
            ORDER BY rg.id DESC
            OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY
          `);
        }

        if (args.entity === 'tickets' || args.entity === 'all') {
          const where: Prisma.Sql[] = [companyClause('c.company', filter)];
          if (gate.mode === 'requester') where.push(ticketVisibilitySql(gate, 'c'));
          if (args.status !== undefined) where.push(Prisma.sql`c.id_status_case = ${args.status}`);
          if (text)
            where.push(Prisma.sql`(c.subject_case LIKE ${text} OR c.[description] LIKE ${text})`);
          if (dateFrom) where.push(Prisma.sql`c.creation_date >= ${dateFrom}`);
          if (dateTo) where.push(Prisma.sql`c.creation_date <= ${dateTo}`);
          const whereSql = Prisma.join(where, ' AND ');
          out.tickets = await queryReadOnly<unknown>(Prisma.sql`
            SELECT c.id_case, c.subject_case AS subject, c.id_status_case AS id_status,
                   c.company AS id_company, c.creation_date
            FROM [case] c
            WHERE ${whereSql}
            ORDER BY c.id_case DESC
            OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY
          `);
        }

        const rows =
          ((out.requests as unknown[] | undefined)?.length ?? 0) +
          ((out.tickets as unknown[] | undefined)?.length ?? 0);
        return { result: { limit, offset, ...out }, rows, gate };
      })
  );

  // ===========================================================================
  // TOOLS DE ESCRITURA (categorización) — camino separado, transaccional y
  // parametrizado. NO pasan por el candado de solo lectura (queryReadOnly):
  // usan executeWrite (src/write.ts), exclusivo de estas dos tools. El resto
  // del servidor sigue en solo lectura.
  // ===========================================================================

  // ---------------------------------------------------------------------------
  // kronos_categorize_case  (ESCRITURA) — tabla puente category_case
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_categorize_case',
    'ESCRITURA. Asigna/recategoriza la terna (categoría, subcategoría, actividad) de un caso de mesa de ayuda en la tabla puente category_case. Solo afecta casos del alcance de empresa de la key. Valida que la terna sea jerárquicamente coherente. Transaccional y auditada.',
    {
      id_case: z.number().int().describe('id_case del caso a categorizar.'),
      id_category: z.number().int().describe('id_category (raíz de la terna).'),
      id_subcategory: z.number().int().describe('id_subcategory (debe colgar de id_category).'),
      id_activity: z.number().int().describe('id_activity (debe colgar de id_subcategory).'),
      companyId: z
        .number()
        .int()
        .optional()
        .describe('Empresa a acotar; se interseca con el alcance de la key.'),
    },
    async (args) =>
      withAudit(ctx, 'kronos_categorize_case', args, async () => {
        const filter = effectiveCompanyFilter(ctx.scope, args.companyId ?? null);
        const scopeClause = companyClause('c.company', filter);

        const result = await executeWrite(async (tx: TxClient) => {
          // a. El caso existe y pertenece al alcance. Si no, error genérico
          //    (no se confirma existencia fuera de alcance — regla de oro).
          const inScope = await tx.$queryRaw<{ ok: number }[]>(Prisma.sql`
            SELECT TOP 1 1 AS ok
            FROM [case] c
            WHERE c.id_case = ${args.id_case} AND ${scopeClause}
          `);
          if (inScope.length === 0) {
            throw new Error('caso inexistente o fuera de alcance');
          }

          // b. La terna categoría/subcategoría/actividad es coherente.
          const coherent = await tx.$queryRaw<{ ok: number }[]>(Prisma.sql`
            SELECT TOP 1 1 AS ok
            FROM activity a
            INNER JOIN subcategory s ON s.id_subcategory = a.id_subcategory
            WHERE a.id_activity = ${args.id_activity}
              AND a.id_subcategory = ${args.id_subcategory}
              AND s.id_category = ${args.id_category}
          `);
          if (coherent.length === 0) {
            throw new Error('terna categoría/subcategoría/actividad inconsistente');
          }

          // c. UPSERT en la tabla puente (1:1 con el caso).
          const updated = await tx.$executeRaw(Prisma.sql`
            UPDATE category_case
            SET id_category = ${args.id_category},
                id_subcategory = ${args.id_subcategory},
                id_activity = ${args.id_activity}
            WHERE id_case = ${args.id_case}
          `);
          let action: 'updated' | 'inserted' = 'updated';
          if (updated === 0) {
            await tx.$executeRaw(Prisma.sql`
              INSERT INTO category_case (id_case, id_category, id_subcategory, id_activity)
              VALUES (${args.id_case}, ${args.id_category}, ${args.id_subcategory}, ${args.id_activity})
            `);
            action = 'inserted';
          }

          // d. Resolver nombres (barato) para una respuesta clara.
          const names = await tx.$queryRaw<
            { category: string | null; subcategory: string | null; activity: string | null }[]
          >(Prisma.sql`
            SELECT cat.category, s.subcategory, a.activity
            FROM activity a
            INNER JOIN subcategory s ON s.id_subcategory = a.id_subcategory
            INNER JOIN category cat ON cat.id_category = s.id_category
            WHERE a.id_activity = ${args.id_activity}
              AND a.id_subcategory = ${args.id_subcategory}
              AND cat.id_category = ${args.id_category}
          `);

          return {
            id_case: args.id_case,
            action,
            rowsAffected: action === 'updated' ? updated : 1,
            category: { id_category: args.id_category, name: names[0]?.category ?? null },
            subcategory: {
              id_subcategory: args.id_subcategory,
              name: names[0]?.subcategory ?? null,
            },
            activity: { id_activity: args.id_activity, name: names[0]?.activity ?? null },
          };
        });

        return { result, rows: 1 };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_categorize_request  (ESCRITURA) — process_category_request_general
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_categorize_request',
    'ESCRITURA. Asigna/recategoriza el PROCESO (process_category) de una solicitud general en la tabla puente process_category_request_general. Solo afecta solicitudes del alcance de empresa de la key. Valida que el proceso esté activo y habilitado para la empresa de la solicitud. Transaccional y auditada.',
    {
      id_request: z.number().int().describe('requests_general.id de la solicitud a categorizar.'),
      id_process_category: z
        .number()
        .int()
        .describe('process_category.id del proceso a asignar (debe estar activo y habilitado para la empresa).'),
      companyId: z
        .number()
        .int()
        .optional()
        .describe('Empresa a acotar; se interseca con el alcance de la key.'),
    },
    async (args) =>
      withAudit(ctx, 'kronos_categorize_request', args, async () => {
        const filter = effectiveCompanyFilter(ctx.scope, args.companyId ?? null);
        const scopeClause = companyClause('rg.id_company', filter);

        const result = await executeWrite(async (tx: TxClient) => {
          // a. La solicitud existe y pertenece al alcance. Resolvemos su empresa
          //    para validar la habilitación del proceso contra esa empresa.
          const reqRow = await tx.$queryRaw<{ id_company: number }[]>(Prisma.sql`
            SELECT TOP 1 rg.id_company
            FROM requests_general rg
            WHERE rg.id = ${args.id_request} AND ${scopeClause}
          `);
          const idCompany = reqRow[0]?.id_company;
          if (idCompany === undefined) {
            throw new Error('solicitud inexistente o fuera de alcance');
          }

          // b. El proceso existe, está activo y su category_request está
          //    habilitada para la empresa de la solicitud.
          const okProcess = await tx.$queryRaw<{ ok: number }[]>(Prisma.sql`
            SELECT TOP 1 1 AS ok
            FROM process_category pc
            INNER JOIN company_category_request ccr
              ON ccr.id_category_request = pc.id_category_request
            WHERE pc.id = ${args.id_process_category}
              AND pc.active = 1
              AND ccr.id_company = ${idCompany}
          `);
          if (okProcess.length === 0) {
            throw new Error('proceso inexistente, inactivo o no habilitado para la empresa');
          }

          // c. UPSERT en la tabla puente (1:1 con la solicitud).
          const updated = await tx.$executeRaw(Prisma.sql`
            UPDATE process_category_request_general
            SET id_process_category = ${args.id_process_category}
            WHERE id_request_general = ${args.id_request}
          `);
          let action: 'updated' | 'inserted' = 'updated';
          if (updated === 0) {
            await tx.$executeRaw(Prisma.sql`
              INSERT INTO process_category_request_general (id_request_general, id_process_category)
              VALUES (${args.id_request}, ${args.id_process_category})
            `);
            action = 'inserted';
          }

          // Sincronización opcional de la columna legacy del row (best-effort,
          // dentro de la misma transacción), igual que hace parcialmente la app.
          await tx.$executeRaw(Prisma.sql`
            UPDATE requests_general
            SET id_process_category = ${args.id_process_category}
            WHERE id = ${args.id_request}
          `);

          // d. Nombre del proceso para una respuesta clara.
          const names = await tx.$queryRaw<{ process_category: string | null }[]>(Prisma.sql`
            SELECT pc.process_category
            FROM process_category pc
            WHERE pc.id = ${args.id_process_category}
          `);

          return {
            id_request: args.id_request,
            id_company: idCompany,
            action,
            rowsAffected: action === 'updated' ? updated : 1,
            process: {
              id_process_category: args.id_process_category,
              name: names[0]?.process_category ?? null,
            },
          };
        });

        return { result, rows: 1 };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_create_request  (ESCRITURA) — crea una solicitud + workflow + notifs
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_create_request',
    'ESCRITURA. Crea una nueva solicitud en SynerLink: inserta en requests_general, la vincula a su categoría de proceso, instancia automáticamente las tareas del workflow y registra notificaciones (en la app) para el responsable del proceso y los asignados. Acotada a las empresas del alcance de la key. Valida empresa, proceso (activo y habilitado para la empresa) y solicitante. Transaccional y auditada. Use kronos_list_process_categories para el id_process_category y kronos_list_users para el solicitante.',
    {
      companyId: z.number().int().describe('id_company de la empresa de la solicitud (debe estar en el alcance de la key).'),
      subject: z.string().min(1).describe('Asunto de la solicitud (subject_request).'),
      description: z.string().min(1).describe('Descripción de la solicitud.'),
      requesterUserId: z.string().min(1).describe('id del usuario solicitante (user.id). Resuélvalo con kronos_list_users.'),
      id_process_category: z.number().int().describe('process_category.id del proceso al que pertenece (kronos_list_process_categories).'),
      url: z.string().optional().describe('URL opcional asociada a la solicitud.'),
    },
    async (args) =>
      withAudit(ctx, 'kronos_create_request', args, async () => {
        const filter = effectiveCompanyFilter(ctx.scope, args.companyId);
        const result = await executeWrite(async (tx: TxClient) => {
          // 1. La empresa existe y está en el alcance de la key.
          const okCompany = await tx.$queryRaw<{ ok: number }[]>(Prisma.sql`
            SELECT TOP 1 1 AS ok
            FROM company c
            WHERE c.id_company = ${args.companyId} AND ${companyClause('c.id_company', filter)}
          `);
          if (okCompany.length === 0) {
            throw new Error('empresa inexistente o fuera de alcance');
          }

          // 2. El proceso existe, está activo y está habilitado para la empresa.
          const okProcess = await tx.$queryRaw<{ ok: number }[]>(Prisma.sql`
            SELECT TOP 1 1 AS ok
            FROM process_category pc
            INNER JOIN company_category_request ccr
              ON ccr.id_category_request = pc.id_category_request
            WHERE pc.id = ${args.id_process_category}
              AND pc.active = 1
              AND ccr.id_company = ${args.companyId}
          `);
          if (okProcess.length === 0) {
            throw new Error('proceso inexistente, inactivo o no habilitado para la empresa');
          }

          // Temporary block: nobody creates requests in this process until it ends. Tell the person this sentence.
          const blocked = await activeBlockMessage(tx, args.id_process_category);
          if (blocked) throw new Error(blocked);

          // 3. El solicitante existe.
          const okUser = await tx.$queryRaw<{ ok: number }[]>(Prisma.sql`
            SELECT TOP 1 1 AS ok FROM [user] u WHERE u.id = ${args.requesterUserId}
          `);
          if (okUser.length === 0) {
            throw new Error('usuario solicitante inexistente');
          }

          // 4. Insertar la solicitud (status_req = 1 = Abierto).
          const inserted = await tx.$queryRaw<{ id: number }[]>(Prisma.sql`
            INSERT INTO requests_general (description, subject_request, id_company, id_requester, status_req, url)
            OUTPUT INSERTED.id
            VALUES (${args.description}, ${args.subject}, ${args.companyId}, ${args.requesterUserId}, 1, ${args.url ?? null})
          `);
          const newRow = inserted[0];
          if (!newRow) {
            throw new Error('no se pudo crear la solicitud');
          }
          const newId = newRow.id;

          // 5. Vincular la solicitud a su categoría de proceso.
          await tx.$executeRaw(Prisma.sql`
            INSERT INTO process_category_request_general (id_request_general, id_process_category)
            VALUES (${newId}, ${args.id_process_category})
          `);

          // 6. Instanciar las tareas IGUAL que la app (createGeneralRequest):
          //    solo activas, condiciones por opción, creación diferida de las
          //    secuenciales (solo la primera) y autorizaciones sin responsable.
          //    Antes se creaban TODAS las tareas del flujo de una vez.
          const createdTasks = await instantiateInitialTasks(tx, newId, args.id_process_category);

          // 7. Correos: encargados del proceso + responsables de las tareas creadas.
          const processEmails = await processOwnerEmails(tx, args.id_process_category);
          const processEmail = processEmails[0] ?? null;
          const taskEmails = Array.from(
            new Set(createdTasks.map((t) => t.email).filter((e): e is string => Boolean(e)))
          );

          // 8. Notificaciones en la app (tabla notifications), igual que notifyNewRequest.
          const requesterEmail = await tx.$queryRaw<{ email: string | null }[]>(Prisma.sql`
            SELECT TOP 1 u.email FROM [user] u WHERE u.id = ${args.requesterUserId}
          `);
          await insertNewRequestNotifications(tx, {
            requestId: newId,
            subject: args.subject,
            creatorEmail: requesterEmail[0]?.email ?? null,
            processEmails,
            taskEmails,
            url: args.url ?? null,
          });

          return {
            id_request: newId,
            id_company: args.companyId,
            id_process_category: args.id_process_category,
            requester: args.requesterUserId,
            tasksCreated: createdTasks.length,
            notified: { processEmail, taskEmails },
          };
        });
        return { result, rows: 1 };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_log_agent_decision (WRITE): the agent records what it read, what it
  // extracted and what it decided, in the request execution history (step 'agent').
  // ---------------------------------------------------------------------------
  server.tool(
    'kronos_log_agent_decision',
    'ESCRITURA. Registra en el HISTORIAL DE EJECUCIÓN de la solicitud un paso del agente: qué leyó (documentos o datos de entrada), qué obtuvo (datos extraídos con su fuente) y qué decidió y por qué. Lo ven las personas en la línea de tiempo de la solicitud para revisar y mejorar al agente. Úselo en CADA decisión relevante (revisión, tipología propuesta, observaciones, plantilla elegida, campos que quedaron por definir). No guarde contenido de archivos ni datos sensibles innecesarios. Acotada a las empresas del alcance de la key.',
    {
      requestId: z.number().int().positive().describe('id de la solicitud (requests_general.id).'),
      taskId: z.number().int().positive().optional().describe('task_request_general.id de la tarea en la que trabaja el agente (opcional).'),
      stepName: z.string().min(1).max(200).describe('Nombre corto del paso, p. ej. "Revisión preliminar de documentos".'),
      read: z
        .array(z.object({ item: z.string().min(1).max(300), detail: z.string().max(1000).optional() }))
        .max(50)
        .optional()
        .describe('ENTRÓ: documentos o datos que leyó (nombre del archivo, campo, etc.) con un detalle opcional.'),
      extracted: z
        .array(z.object({ field: z.string().min(1).max(200), value: z.string().max(2000), source: z.string().max(300).optional() }))
        .max(300)
        .optional()
        .describe('SALIÓ: datos que obtuvo, cada uno con su fuente (documento y página, si aplica).'),
      decision: z.string().min(1).max(2000).describe('DECIDIÓ: la decisión tomada, en una o dos frases.'),
      reasons: z.array(z.string().min(1).max(1000)).max(30).optional().describe('Razones de la decisión, una por elemento.'),
      confidence: z.enum(['alta', 'media', 'baja']).optional().describe('Confianza del agente en la decisión.'),
      status: z.enum(['ok', 'skipped', 'error']).optional().describe('ok (por defecto), skipped (no aplicó) o error.'),
    },
    async (args) =>
      withAudit(ctx, 'kronos_log_agent_decision', sanitizeForLog(args), async () => {
        const filter = effectiveCompanyFilter(ctx.scope, null);
        const scopeClause = companyClause('rg.id_company', filter);
        const agentCode = ctx.scope.agentCode || ctx.scope.agent;
        const id = await executeWrite(async (t: TxClient) => {
          const req = await t.$queryRaw<{ id_company: number }[]>(Prisma.sql`
            SELECT TOP 1 rg.id_company FROM requests_general rg WHERE rg.id = ${args.requestId} AND ${scopeClause}
          `);
          if (!req[0]) throw new Error('solicitud inexistente o fuera de alcance');
          if (args.taskId !== undefined) {
            const task = await t.$queryRaw<{ ok: number }[]>(Prisma.sql`
              SELECT TOP 1 1 AS ok FROM task_request_general trg
              WHERE trg.id = ${args.taskId} AND trg.id_request_general = ${args.requestId}
            `);
            if (!task[0]) throw new Error('la tarea no pertenece a la solicitud');
          }
          const detail = {
            read: args.read ?? [],
            extracted: args.extracted ?? [],
            decision: args.decision,
            reasons: args.reasons ?? [],
            confidence: args.confidence ?? null,
          };
          return insertAgentStep(
            {
              idRequest: args.requestId,
              idTaskRequest: args.taskId ?? null,
              stepName: args.stepName,
              status: args.status ?? 'ok',
              agentCode,
              idCompany: req[0].id_company,
              actionKey: 'decision',
              requestSummary: (args.read ?? []).map((r) => r.item).join(' · ') || null,
              responseSummary: args.decision,
              detail,
              companyIds: ctx.scope.allCompanies ? null : ctx.scope.companyIds,
            },
            t
          );
        });
        return { result: { id_step: id, id_request: args.requestId, recorded: true }, rows: 1 };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_add_note  (ESCRITURA) — agrega una nota a la bitácora de una solicitud
  // ---------------------------------------------------------------------------
  // Replica EXACTAMENTE la ruta de la app (POST /api/requests-general/notes):
  //   INSERT INTO notes (note, id_request, created_by) ...  (creation_date por
  //   default de la BD). Transaccional, parametrizada, validada por alcance de
  //   empresa y auditada. El candado assertReadOnlySql queda intacto: esta tool
  //   escribe por el camino dedicado executeWrite (src/write.ts).
  //
  // Notificación por correo (opcional): reutiliza el MISMO servicio de correo de
  // la app (API_EMAIL -> POST {base}/sapsend/sendMessage con el contrato
  // { userEmail, title, table, outro, logoUrl }). NO se inventa un mailer/SMTP
  // nuevo. La URL del servicio se toma de process.env.KRONOS_MCP_API_EMAIL (o
  // API_EMAIL como respaldo). Si no está configurada, la nota SÍ se inserta y se
  // devuelve emailSent:false con el motivo. El correo se dispara FUERA de la
  // transacción (I/O de red) para no sostener la transacción de BD.
  server.tool(
    'kronos_add_note',
    'ESCRITURA. Agrega una nota/seguimiento a la bitácora de una solicitud general (tabla notes: note + id_request + created_by; creation_date por default). Acotada a las empresas del alcance de la key. Opcionalmente (notifyByEmail=true) dispara la MISMA notificación por correo de la app a los participantes del proceso (solicitante + responsables del proceso + asignados de las tareas). Transaccional, parametrizada y auditada. Use kronos_get_request para ubicar la solicitud y kronos_list_users para el autor.',
    {
      requestId: z.number().int().describe('requests_general.id de la solicitud a la que se agrega la nota.'),
      note: z.string().min(1).describe('Texto de la nota (no vacío).'),
      notifyByEmail: z
        .boolean()
        .optional()
        .default(false)
        .describe('Si es true, notifica por correo a los participantes del proceso (igual que el check de la app).'),
      authorUserId: z
        .string()
        .optional()
        .describe('user.id que figura como autor de la nota (created_by). Por defecto Nicolás Rivera.'),
      companyId: z
        .number()
        .int()
        .optional()
        .describe('Empresa a acotar; se interseca con el alcance de la key.'),
    },
    async (args) =>
      withAudit(ctx, 'kronos_add_note', args, async () => {
        const DEFAULT_AUTHOR = 'cmgicd6470000ekpi1a33o581'; // Nicolás Rivera
        const authorUserId =
          args.authorUserId && args.authorUserId.trim() ? args.authorUserId.trim() : DEFAULT_AUTHOR;
        const filter = effectiveCompanyFilter(ctx.scope, args.companyId ?? null);
        const scopeClause = companyClause('rg.id_company', filter);

        // Escritura transaccional (inserción de la nota + recolección de datos
        // para el correo). El correo se envía DESPUÉS del commit.
        const tx = await executeWrite(async (t: TxClient) => {
          // a. La solicitud existe y pertenece al alcance. Recuperamos datos
          //    de contexto para el cuerpo del correo (mismos campos que la app).
          const reqRow = await t.$queryRaw<
            {
              id: number;
              id_company: number;
              subject: string | null;
              created_at: Date | null;
              company: string | null;
              category: string | null;
              process: string | null;
            }[]
          >(Prisma.sql`
            SELECT TOP 1 rg.id, rg.id_company, rg.subject_request AS subject, rg.created_at,
                   c.company AS company, cr.category AS category, pc.process AS process
            FROM requests_general rg
            INNER JOIN company c ON c.id_company = rg.id_company
            LEFT JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
            LEFT JOIN process_category pc ON pc.id = pcrg.id_process_category
            LEFT JOIN category_request cr ON cr.id = pc.id_category_request
            WHERE rg.id = ${args.requestId} AND ${scopeClause}
          `);
          const request = reqRow[0];
          if (!request) {
            throw new Error('solicitud inexistente o fuera de alcance');
          }

          // b. El autor existe.
          const okUser = await t.$queryRaw<{ ok: number }[]>(Prisma.sql`
            SELECT TOP 1 1 AS ok FROM [user] u WHERE u.id = ${authorUserId}
          `);
          if (okUser.length === 0) {
            throw new Error('usuario autor de la nota inexistente');
          }

          // c. Insertar la nota, IGUAL que POST /api/requests-general/notes.
          const inserted = await t.$queryRaw<{ id_note: number; creation_date: Date | null }[]>(
            Prisma.sql`
              INSERT INTO notes (note, id_request, created_by)
              OUTPUT INSERTED.id_note, INSERTED.creation_date
              VALUES (${args.note.trim()}, ${args.requestId}, ${authorUserId})
            `
          );
          const noteRow = inserted[0];
          if (!noteRow) {
            throw new Error('no se pudo insertar la nota');
          }

          // d. Si se pidió correo, recolectar destinatarios (participantes del
          //    proceso): solicitante + responsables del proceso + asignados de
          //    las tareas de la solicitud. Se filtran correos vacíos/duplicados.
          let recipients: string[] = [];
          if (args.notifyByEmail) {
            const rows = await t.$queryRaw<{ email: string | null }[]>(Prisma.sql`
              SELECT u.email
              FROM [user] u
              INNER JOIN requests_general rg ON rg.id_requester = u.id
              WHERE rg.id = ${args.requestId}
              UNION
              SELECT u.email
              FROM user_process_category_request_general upcrg
              INNER JOIN process_category_request_general pcrg
                ON pcrg.id_process_category = upcrg.id_process_category
              INNER JOIN [user] u ON u.id = upcrg.id_user
              WHERE pcrg.id_request_general = ${args.requestId}
              UNION
              SELECT u.email
              FROM task_request_general trg
              INNER JOIN [user] u ON u.id = trg.id_assigned
              WHERE trg.id_request_general = ${args.requestId}
            `);
            recipients = Array.from(
              new Set(rows.map((r) => (r.email ?? '').trim()).filter((e) => e.length > 0))
            );
          }

          return {
            request,
            id_note: noteRow.id_note,
            creation_date: noteRow.creation_date,
            recipients,
          };
        });

        // -----------------------------------------------------------------------
        // Notificación por correo (fuera de la transacción). Reutiliza el mismo
        // servicio de la app; NO inventa mailer/SMTP. Nunca tumba la respuesta:
        // la nota ya quedó insertada.
        // -----------------------------------------------------------------------
        let emailSent = false;
        let emailInfo: Record<string, unknown> = {};
        if (args.notifyByEmail) {
          const apiEmailBase = (process.env.KRONOS_MCP_API_EMAIL ?? process.env.API_EMAIL ?? '').trim();
          if (!apiEmailBase) {
            emailInfo = {
              skipped: true,
              reason:
                'Servicio de correo no configurado (defina KRONOS_MCP_API_EMAIL en mcp/.env para reutilizar el mailer de la app). La nota se insertó igual.',
              recipients: tx.recipients,
            };
          } else if (tx.recipients.length === 0) {
            emailInfo = { skipped: true, reason: 'no hay destinatarios con correo válido', recipients: [] };
          } else {
            try {
              const targetUrl = `${apiEmailBase.replace(/\/+$/, '')}/sapsend/sendMessage`;
              const createdAt = tx.request.created_at
                ? new Date(tx.request.created_at).toISOString().split('T')[0]
                : 'N/A';
              const table = [
                {
                  'ID de la Solicitud': tx.request.id,
                  Asunto: tx.request.subject ?? '',
                  'Categoría': tx.request.category ?? '',
                  Proceso: tx.request.process ?? '',
                  Empresa: tx.request.company ?? '',
                  'Fecha de Creación': createdAt,
                },
              ];
              const safeNote = args.note
                .trim()
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;');
              const outro =
                `<div style="margin-top:20px;padding:15px;border-radius:8px;background:#f8f9fa;border:1px solid #e0e0e0;">` +
                `<h3 style="margin:0 0 10px 0;font-size:16px;">Nota agregada</h3>` +
                `<p style="margin:0;white-space:pre-wrap;word-break:break-word;overflow-wrap:break-word;line-height:1.6;font-size:14px;">${safeNote}</p></div>` +
                `<p style="margin-top:20px;">Este es un mensaje automático del sistema de Solicitudes Generales. Se ha agregado una nueva nota a la solicitud #${tx.request.id}.</p>`;
              const payload = {
                userEmail: tx.recipients.join('; '),
                title: `Nueva Nota en la Solicitud #${tx.request.id} - ${tx.request.subject ?? ''}`,
                table,
                outro,
                logoUrl: 'https://farmalogica.com.co/imagenes/logos/logo20.png',
              };
              const res = await fetch(targetUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(20000),
              });
              const bodyText = await res.text();
              if (res.status >= 200 && res.status < 300) {
                emailSent = true;
                emailInfo = { recipients: tx.recipients, status: res.status };
              } else {
                emailInfo = {
                  error: 'el servicio de correo rechazó el envío',
                  status: res.status,
                  details: bodyText.slice(0, 500),
                  recipients: tx.recipients,
                };
              }
            } catch (err) {
              emailInfo = {
                error: 'fallo al invocar el servicio de correo',
                details: (err as Error).message,
                recipients: tx.recipients,
              };
            }
          }
        }

        return {
          result: {
            id_note: tx.id_note,
            id_request: args.requestId,
            id_company: tx.request.id_company,
            created_by: authorUserId,
            creation_date: tx.creation_date,
            notifyByEmail: Boolean(args.notifyByEmail),
            emailSent,
            email: args.notifyByEmail ? emailInfo : undefined,
          },
          rows: 1,
        };
      })
  );

  // ---------------------------------------------------------------------------
  // kronos_resolve_task  (ESCRITURA) — resuelve/cierra una tarea del workflow
  // ---------------------------------------------------------------------------
  // Replica la ruta de la app (POST /api/requests-general/update-activities):
  // marca la actividad como Resuelta (id_status = 2), fija la resolución y los
  // tiempos de cierre (date_resolution / end_date = GETDATE()) y deja registrado
  // quién la ejecutó finalmente (id_executor_final). Todo transaccional,
  // parametrizado, validado por alcance de empresa y auditado. El candado
  // assertReadOnlySql queda intacto: escribe por el camino dedicado executeWrite.
  //
  // GATE SECUENCIAL: si la plantilla de la tarea (task_process_category) es
  // secuencial (is_sequential = 1), la tarea inmediatamente anterior del flujo
  // (por display_order, luego id_task) DEBE estar cerrada (id_status en 2 =
  // Resuelto o 3 = Cancelado) antes de poder resolver esta. Si no lo está, se
  // rechaza (mismo comportamiento que la app).
  //
  // CREACIÓN DIFERIDA: al cerrar la tarea, si todas sus instancias quedan
  // cerradas y la SIGUIENTE tarea secuencial del flujo aún no existe como
  // instancia de esta solicitud, se instancia (id_status = 4 = Sin Empezar)
  // para sus responsables y se registran las notificaciones en la app, igual
  // que la app al avanzar el workflow.
  server.tool(
    'kronos_resolve_task',
    'ESCRITURA. Resuelve/cierra una actividad del workflow de una solicitud (tabla task_request_general): la marca como Resuelta (id_status = 2), guarda la resolución y fija date_resolution/end_date = GETDATE(), y registra el ejecutor final (id_executor_final). Respeta el gate secuencial (si la plantilla es secuencial, la actividad anterior debe estar cerrada) y, al cerrar, instancia la siguiente actividad secuencial del flujo si corresponde (Sin Empezar) con sus notificaciones. Acotada a las empresas del alcance de la key. Transaccional, parametrizada y auditada. Use kronos_list_request_tasks o kronos_get_request para ubicar la actividad (task_request_general.id) y kronos_list_users para el ejecutor.',
    {
      taskId: z
        .number()
        .int()
        .describe('task_request_general.id de la actividad del workflow a resolver.'),
      resolution: z
        .string()
        .min(1)
        .describe('Texto de la resolución/observación con que se cierra la actividad (no vacío).'),
      executorUserId: z
        .string()
        .optional()
        .describe('user.id que se registra como ejecutor final (id_executor_final). Por defecto se conserva el asignado actual (id_assigned).'),
      companyId: z
        .number()
        .int()
        .optional()
        .describe('Empresa a acotar; se interseca con el alcance de la key.'),
    },
    async (args) =>
      withAudit(ctx, 'kronos_resolve_task', args, async () => {
        const filter = effectiveCompanyFilter(ctx.scope, args.companyId ?? null);
        const scopeClause = companyClause('rg.id_company', filter);
        const resolutionText = args.resolution.trim();

        const result = await executeWrite(async (t: TxClient) => {
          // 1. La actividad existe, pertenece a una solicitud del alcance, y
          //    recuperamos sus datos de contexto (incluida la plantilla).
          const taskRows = await t.$queryRaw<
            {
              id: number;
              id_request_general: number;
              id_task: number;
              id_status: number | null;
              id_assigned: string | null;
              id_company: number;
              id_process_category: number | null;
              is_sequential: boolean | null;
              display_order: number | null;
            }[]
          >(Prisma.sql`
            SELECT TOP 1 trg.id, trg.id_request_general, trg.id_task, trg.id_status,
                   trg.id_assigned, rg.id_company,
                   tpc.id_process_category, tpc.is_sequential, tpc.display_order
            FROM task_request_general trg
            INNER JOIN requests_general rg ON rg.id = trg.id_request_general
            LEFT JOIN task_process_category tpc ON tpc.id = trg.id_task
            WHERE trg.id = ${args.taskId} AND ${scopeClause}
          `);
          const task = taskRows[0];
          if (!task) {
            throw new Error('actividad inexistente o fuera de alcance');
          }
          if (task.id_status === 2 || task.id_status === 3) {
            throw new Error('la actividad ya está cerrada (resuelta o cancelada)');
          }

          // Enrolled agents (automatic dispatch) only close their own, non-approval tasks.
          await assertAgentMayResolve(t, ctx.scope.agentCode, args.taskId, args.executorUserId);

          // 2. Ejecutor final: el indicado o, por defecto, el asignado actual.
          let executor = args.executorUserId && args.executorUserId.trim()
            ? args.executorUserId.trim()
            : task.id_assigned;
          if (args.executorUserId && args.executorUserId.trim()) {
            const okUser = await t.$queryRaw<{ ok: number }[]>(Prisma.sql`
              SELECT TOP 1 1 AS ok FROM [user] u WHERE u.id = ${executor}
            `);
            if (okUser.length === 0) {
              throw new Error('usuario ejecutor final inexistente');
            }
          }

          // 3. Gate secuencial: si la plantilla es secuencial, la actividad
          //    inmediatamente anterior del flujo (por display_order, luego
          //    id_task) debe estar cerrada (2 Resuelto o 3 Cancelado) en esta
          //    misma solicitud.
          if (task.is_sequential && task.id_process_category != null) {
            const prevRows = await t.$queryRaw<{ id_status: number | null }[]>(Prisma.sql`
              SELECT TOP 1 prev.id_status
              FROM task_request_general prev
              INNER JOIN task_process_category ptpc ON ptpc.id = prev.id_task
              WHERE prev.id_request_general = ${task.id_request_general}
                AND ptpc.id_process_category = ${task.id_process_category}
                AND (
                      ISNULL(ptpc.display_order, 2147483647) < ISNULL(${task.display_order}, 2147483647)
                   OR (ISNULL(ptpc.display_order, 2147483647) = ISNULL(${task.display_order}, 2147483647)
                       AND prev.id_task < ${task.id_task})
                    )
              ORDER BY ISNULL(ptpc.display_order, 2147483647) DESC, prev.id_task DESC
            `);
            const prev = prevRows[0];
            if (prev && prev.id_status !== 2 && prev.id_status !== 3) {
              throw new Error(
                'gate secuencial: la actividad anterior del flujo aún no está resuelta/cancelada; no se puede cerrar esta actividad todavía'
              );
            }
          }

          // 4. Cerrar la actividad, igual que la app (update-activities).
          const updated = await t.$executeRaw(Prisma.sql`
            UPDATE task_request_general
            SET id_status = 2,
                resolution = ${resolutionText},
                date_resolution = GETDATE(),
                end_date = GETDATE(),
                id_executor_final = ${executor}
            WHERE id = ${args.taskId}
          `);
          if (updated === 0) {
            throw new Error('no se pudo actualizar la actividad');
          }
          await completeDispatch(t, args.taskId);

          // 5. Creación diferida de la siguiente actividad secuencial del flujo.
          //    Solo si esta plantilla es secuencial, TODAS sus instancias de
          //    esta solicitud quedaron cerradas, y la siguiente plantilla
          //    secuencial aún no está instanciada en esta solicitud.
          const created: { id_task: number; assignees: string[] }[] = [];
          if (task.is_sequential && task.id_process_category != null) {
            const openSame = await t.$queryRaw<{ pend: number }[]>(Prisma.sql`
              SELECT COUNT(*) AS pend
              FROM task_request_general trg
              WHERE trg.id_request_general = ${task.id_request_general}
                AND trg.id_task = ${task.id_task}
                AND trg.id_status NOT IN (2, 3)
            `);
            const stillOpen = Number(openSame[0]?.pend ?? 0);
            if (stillOpen === 0) {
              // Siguiente plantilla secuencial del proceso (por display_order,
              // luego id) que NO tenga aún instancia en esta solicitud.
              const nextTemplates = await t.$queryRaw<{ id_task: number }[]>(Prisma.sql`
                SELECT ntpc.id AS id_task
                FROM task_process_category ntpc
                WHERE ntpc.id_process_category = ${task.id_process_category}
                  AND ntpc.active = 1
                  AND ntpc.is_sequential = 1
                  AND (
                        ISNULL(ntpc.display_order, 2147483647) > ISNULL(${task.display_order}, 2147483647)
                     OR (ISNULL(ntpc.display_order, 2147483647) = ISNULL(${task.display_order}, 2147483647)
                         AND ntpc.id > ${task.id_task})
                      )
                  AND NOT EXISTS (
                        SELECT 1 FROM task_request_general etrg
                        WHERE etrg.id_request_general = ${task.id_request_general}
                          AND etrg.id_task = ntpc.id
                      )
                  -- Conditional tasks: only if the request chose one of their
                  -- options (OR), same as the app (advanceSequentialTask).
                  AND (
                        NOT EXISTS (SELECT 1 FROM task_condition_option tco WHERE tco.id_task = ntpc.id)
                     OR EXISTS (
                          SELECT 1 FROM task_condition_option tco
                          INNER JOIN request_form_value rfv ON rfv.id_option = tco.id_option
                          WHERE tco.id_task = ntpc.id
                            AND rfv.id_request_general = ${task.id_request_general}
                        )
                      )
                ORDER BY ISNULL(ntpc.display_order, 2147483647) ASC, ntpc.id ASC
              `);
              const nextTemplate = nextTemplates[0];
              if (nextTemplate) {
                // Option assignees (task_option_assignee) replace the template
                // assignees, same as the app (optionAssignees).
                const optionAssignees = await t.$queryRaw<{ id_user: string; email: string | null }[]>(
                  Prisma.sql`
                    SELECT DISTINCT toa.id_user, u.email
                    FROM task_option_assignee toa
                    INNER JOIN request_form_value rfv ON rfv.id_option = toa.id_option
                    INNER JOIN [user] u ON u.id = toa.id_user
                    WHERE toa.id_task = ${nextTemplate.id_task}
                      AND rfv.id_request_general = ${task.id_request_general}
                      AND u.isActive = 1
                  `
                );
                const assignees = optionAssignees.length
                  ? optionAssignees
                  : await t.$queryRaw<{ id_user: string; email: string | null }[]>(
                      Prisma.sql`
                        SELECT utrg.id_user, u.email
                        FROM user_task_request_general utrg
                        INNER JOIN [user] u ON u.id = utrg.id_user
                        WHERE utrg.id_task = ${nextTemplate.id_task}
                      `
                    );
                for (const a of assignees) {
                  await t.$executeRaw(Prisma.sql`
                    INSERT INTO task_request_general (id_request_general, id_task, id_status, id_assigned)
                    VALUES (${task.id_request_general}, ${nextTemplate.id_task}, 4, ${a.id_user})
                  `);
                }
                // Notificaciones en la app (campana) para los nuevos asignados.
                const activitiesUrl = `/process/request-general/view-activities?id=${task.id_request_general}&from=assigned-activities`;
                const emails = Array.from(
                  new Set(assignees.map((a) => (a.email ?? '').trim()).filter((e) => e.length > 0))
                );
                for (const email of emails) {
                  await t.$executeRaw(Prisma.sql`
                    INSERT INTO notifications (email, title, body, url)
                    VALUES (${email}, ${'Actividad asignada · SynerLink'}, ${`Tienes una nueva actividad en la solicitud #${task.id_request_general}`}, ${activitiesUrl})
                  `);
                }
                created.push({
                  id_task: nextTemplate.id_task,
                  assignees: assignees.map((a) => a.id_user),
                });
              }
            }
          }

          return {
            id: task.id,
            id_request: task.id_request_general,
            id_company: task.id_company,
            id_task: task.id_task,
            id_executor_final: executor,
            nextTasksCreated: created,
          };
        });

        return {
          result: {
            id_task_request: result.id,
            id_request: result.id_request,
            id_company: result.id_company,
            id_status: 2,
            resolution: resolutionText,
            id_executor_final: result.id_executor_final,
            nextTasksCreated: result.nextTasksCreated,
          },
          rows: 1,
        };
      })
  );

}
