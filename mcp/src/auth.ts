/**
 * Autenticación por API key (Bearer token) con comparación timing-safe.
 *
 * No hay login de usuario humano: cada agente de IA presenta su propia key.
 * La key se mapea a un alcance (empresas permitidas + rol). El alcance manda
 * sobre cualquier parámetro que el cliente envíe en las tools.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { ApiKeyEntry, UsuariosConfig } from './config.js';
import type { DbApiKeyEntry } from './dbKeys.js';

/** Rol de las llaves de la base: sin privilegio de administración (p. ej. kronos_delete_attachment exige "admin"). */
export const DB_KEY_ROLE = 'reader';

export interface AuthScope {
  agent: string;
  role: string;
  /**
   * `true` para keys admin con alcance comodín `"*"`: ven TODAS las empresas y
   * no se les aplica filtro de empresa. En ese caso `companyIds` queda vacío.
   */
  allCompanies: boolean;
  /**
   * Empresas que la key puede consultar cuando NO es admin. Filtro obligatorio
   * en toda query. Vacío cuando `allCompanies` es `true`.
   */
  companyIds: number[];
  /**
   * Lista blanca de herramientas de la key. `undefined` = sin restricción
   * (keys históricas). Si está definida, solo se registran esas herramientas.
   */
  allowedTools?: string[];
  /** Código del agente (agent.code) que presenta la key, si aplica. */
  agentCode?: string;
  /** Permiso de administración de usuarios (solo llaves que lo definen). */
  usuarios?: UsuariosConfig;
  /** Read scope set in the key file (src/requesterScope.ts). Database keys use dbo.agent_read_scope. */
  readScope?: 'company' | 'requester' | 'system';
}

/**
 * Compara dos secretos en tiempo constante. Para evitar que diferencias de
 * longitud filtren información, ambos se reducen a un digest de tamaño fijo
 * antes de comparar.
 */
function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb);
}

/** Extrae el token de un header `Authorization: Bearer <token>`. */
export function extractBearer(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  if (!match || !match[1]) return null;
  return match[1].trim();
}

/**
 * Resuelve el alcance a partir del token presentado. Recorre TODAS las keys
 * configuradas (sin cortocircuito) para no filtrar por tiempo cuál key existe.
 * Devuelve null si no hay coincidencia.
 */
export function resolveScope(token: string | null, apiKeys: ApiKeyEntry[]): AuthScope | null {
  if (!token) return null;

  let matched: ApiKeyEntry | null = null;
  for (const entry of apiKeys) {
    if (safeEqual(token, entry.key)) {
      matched = entry;
    }
  }

  if (!matched) return null;
  return scopeFromFileEntry(matched);
}

/**
 * Internal check between connectors (2026-12-23, src/tools/chatApproval.ts): is this message the written
 * approval of a person? File keys only, always listed explicitly.
 */
export const CHAT_APPROVAL_TOOL = 'chat_approval_check';

function scopeFromFileEntry(matched: ApiKeyEntry): AuthScope {
  // A key that exists only for the approval check gets no default tools.
  const approvalOnly = Boolean(matched.allowedTools?.length) && matched.allowedTools!.every((t) => t === CHAT_APPROVAL_TOOL);
  const allCompanies = matched.companyIds === '*';
  return {
    agent: matched.agent,
    role: matched.role,
    allCompanies,
    companyIds: allCompanies ? [] : [...(matched.companyIds as number[])],
    ...(matched.allowedTools
      ? {
          allowedTools: approvalOnly ? [...matched.allowedTools] : withDirectChatTools(
            withDefaultProjectAdminTools(
              withDefaultDashboardTools(matched.allowedTools, matched.agentCode, { canWrite: true }),
              matched.agentCode,
              { canWrite: true }
            ),
            matched.agentCode
          ),
        }
      : {}),
    ...(matched.agentCode ? { agentCode: matched.agentCode } : {}),
    ...(matched.usuarios ? { usuarios: structuredClone(matched.usuarios) } : {}),
    ...(matched.readScope ? { readScope: matched.readScope } : {}),
  };
}

/** Compara dos hash SHA-256 hex en tiempo constante (falso si alguno no es un hash válido). */
function safeEqualHash(a: string, b: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(a) || !/^[0-9a-f]{64}$/i.test(b)) return false;
  return timingSafeEqual(Buffer.from(a.toLowerCase(), 'hex'), Buffer.from(b.toLowerCase(), 'hex'));
}

/**
 * Herramientas que actúan «en nombre de» un agente (kronos_request_ia_access, correo_* y
 * proyecto*_): sin agentCode, correo/proyectos tomarían el NOMBRE del cliente como código de
 * agente (codigoAgente en src/correo/concesion.ts y src/proyectos/nucleo.ts). En una llave de
 * la base sin código se descartan aunque estén marcadas (SynerLink ya lo valida al guardar).
 */
export function toolRequiresAgentCode(name: string): boolean {
  return (
    name === 'kronos_request_ia_access' ||
    name === 'chat_enviar_mensaje_usuario' ||
    name === CHAT_APPROVAL_TOOL ||
    name === 'kronos_create_sales_offer_draft' ||
    name === 'kronos_submit_sales_offer_drafts' ||
    name === 'kronos_create_ticket' ||
    name === 'kronos_resolve_ticket' ||
    /^correo_/.test(name) ||
    /^proyectos?_/.test(name) ||
    // dashboard_* resolve the person from the chat turn of the key's agent (src/tools/dashboards.ts).
    /^dashboard_/.test(name) ||
    // direct_chat_* deliver the direct chat of the key's agent (src/tools/directChat.ts).
    /^direct_chat_/.test(name)
  );
}

/** "My dashboards" tools ("Editar con IA"). Mirror of DASHBOARD_TOOLS in src/tools/dashboards.ts. */
export const DASHBOARD_TOOL_NAMES = ['dashboard_sources_list', 'dashboard_get', 'dashboard_save'] as const;
/** The read-only subset: a client in read-only mode gets only these by default. */
export const DASHBOARD_READ_TOOL_NAMES: readonly string[] = ['dashboard_sources_list', 'dashboard_get'];

/**
 * Central switch (2026-12-15): MCP_DASHBOARD_TOOLS_DEFAULT=off turns the default grant off; then only keys
 * that list the tools explicitly get them. Anything else (or unset) = on. Read when a scope is built.
 */
export function dashboardToolsDefaultOn(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = String(env.MCP_DASHBOARD_TOOLS_DEFAULT ?? 'on').trim().toLowerCase();
  return !['off', '0', 'false', 'no'].includes(value);
}

/**
 * Default grant: every key with an agentCode gets the dashboard tools without listing them one by one.
 * dashboard_save only when the client may write (database clients in 'escritura' mode; file keys always).
 * Keys without agentCode get nothing by default (the tools need the agent to resolve the chat turn).
 */
export function withDefaultDashboardTools(
  allowedTools: readonly string[],
  agentCode: string | null | undefined,
  opts: { canWrite: boolean },
  env: NodeJS.ProcessEnv = process.env
): string[] {
  const out = [...allowedTools];
  if (!agentCode || !dashboardToolsDefaultOn(env)) return out;
  const extra = opts.canWrite ? DASHBOARD_TOOL_NAMES : DASHBOARD_READ_TOOL_NAMES;
  for (const t of extra) if (!out.includes(t)) out.push(t);
  return out;
}

/**
 * Project administration on behalf of the person of the turn (2026-12-17, Nicolás Rivera, SynerLink conv 1
 * msgs 56670–56711). See src/tools/projectAdmin.ts.
 *   - proyecto_actualizar / proyecto_miembros: the tools. Without the apply permission they only PREVIEW.
 *   - proyecto_aplicar_cambios: not a tool; the permission to APPLY a confirmed change.
 */
export const PROJECT_UPDATE_TOOL = 'proyecto_actualizar';
export const PROJECT_MEMBERS_TOOL = 'proyecto_miembros';
export const PROJECT_APPLY_PERMISSION = 'proyecto_aplicar_cambios';
export const PROJECT_ADMIN_TOOL_NAMES = [PROJECT_UPDATE_TOOL, PROJECT_MEMBERS_TOOL] as const;
/** Every code of the feature (tools + apply permission), for KNOWN_TOOLS and the catalog. */
export const PROJECT_ADMIN_CODES = [...PROJECT_ADMIN_TOOL_NAMES, PROJECT_APPLY_PERMISSION] as const;

function switchOn(raw: string | undefined, fallback: 'on' | 'off'): boolean {
  const value = String(raw ?? fallback).trim().toLowerCase();
  if (!value) return fallback === 'on';
  return !['off', '0', 'false', 'no'].includes(value);
}

/**
 * Central switch: MCP_PROJECT_ADMIN_TOOLS_DEFAULT=off turns the default grant off; then only keys that
 * list the codes explicitly get them. Anything else (or unset) = on.
 */
export function projectAdminToolsDefaultOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return switchOn(env.MCP_PROJECT_ADMIN_TOOLS_DEFAULT, 'on');
}

/**
 * Default grant: every key with an agentCode gets both tools (preview); the apply permission only when the
 * client may write (same rule as the default dashboard_save). Keys without agentCode get nothing.
 */
export function withDefaultProjectAdminTools(
  allowedTools: readonly string[],
  agentCode: string | null | undefined,
  opts: { canWrite: boolean },
  env: NodeJS.ProcessEnv = process.env
): string[] {
  const out = [...allowedTools];
  if (!agentCode || !projectAdminToolsDefaultOn(env)) return out;
  const extra: string[] = opts.canWrite ? [...PROJECT_ADMIN_CODES] : [...PROJECT_ADMIN_TOOL_NAMES];
  for (const t of extra) if (!out.includes(t)) out.push(t);
  return out;
}

/** Direct chat of the person of the turn, inside a project thread (src/tools/directChat.ts). */
export const DIRECT_CHAT_TOOL_NAMES = ['direct_chat_search', 'direct_chat_read'] as const;

/**
 * Agents with the direct chat tools on: MCP_DIRECT_CHAT_AGENTS is a comma list of agent codes, or `*`.
 * Unset or empty = off for every agent.
 */
export function directChatEnabledFor(agentCode: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  const code = String(agentCode ?? '').trim().toLowerCase();
  if (!code) return false;
  const list = String(env.MCP_DIRECT_CHAT_AGENTS ?? '').split(',').map((item) => item.trim().toLowerCase());
  return list.includes('*') || list.includes(code);
}

/** Default grant to the keys of the enabled agents (read only, so the write mode of the client does not matter). */
export function withDirectChatTools(allowedTools: readonly string[], agentCode: string | null | undefined, env: NodeJS.ProcessEnv = process.env): string[] {
  const out = [...allowedTools];
  if (!directChatEnabledFor(agentCode, env)) return out;
  for (const tool of DIRECT_CHAT_TOOL_NAMES) if (!out.includes(tool)) out.push(tool);
  return out;
}

/**
 * Tools that only a key from the FILE (MCP_API_KEYS) can enable, never a database key (2026-11-24:
 * the agent-initiated chat message is not in the api_permission catalog yet).
 */
// kronos_create_sales_offer_draft (2026-12-14) and kronos_submit_sales_offer_drafts (2026-12-15) are file-key only as well.
export const FILE_KEY_ONLY_TOOLS: ReadonlySet<string> = new Set([CHAT_APPROVAL_TOOL, 'chat_enviar_mensaje_usuario', 'kronos_create_sales_offer_draft', 'kronos_submit_sales_offer_drafts']);

/**
 * Narrow write tools (2026-12-16): a database client in write mode whose ONLY write permissions are these
 * does not get the default dashboard_save. Write mode is needed to load the permission (dbKeys.ts), but it
 * must not turn the client into a general writer (Dylon: kronos_create_ticket only, msg 56249;
 * kronos_resolve_ticket added 2026-12-21, msg 58903).
 */
export const NARROW_WRITE_TOOLS: ReadonlySet<string> = new Set(['kronos_create_ticket', 'kronos_resolve_ticket']);

/** PURE: may this database client get the default dashboard_save? */
export function dbClientGetsDefaultDashboardSave(entry: Pick<DbApiKeyEntry, 'canWrite' | 'writeTools'>): boolean {
  if (entry.canWrite !== true) return false;
  const writes = entry.writeTools ?? [];
  return !(writes.length > 0 && writes.every((t) => NARROW_WRITE_TOOLS.has(t)));
}

/** Alcance de una llave de la base (Permisos API). */
export function scopeFromDbEntry(entry: DbApiKeyEntry): AuthScope {
  return {
    agent: entry.name,
    role: DB_KEY_ROLE,
    allCompanies: entry.allCompanies,
    companyIds: entry.allCompanies ? [] : [...entry.companyIds],
    // SIEMPRE lista blanca (aunque esté vacía): una llave de la base nunca es «sin restricción».
    allowedTools: withDirectChatTools(withDefaultProjectAdminTools(
      withDefaultDashboardTools(
        (entry.agentCode ? [...entry.allowedTools] : entry.allowedTools.filter((t) => !toolRequiresAgentCode(t))).filter(
          (t) => !FILE_KEY_ONLY_TOOLS.has(t)
        ),
        entry.agentCode,
        { canWrite: dbClientGetsDefaultDashboardSave(entry) }
      ),
      entry.agentCode,
      // Same rule as dashboard_save: read-only clients (and narrow-write ones) get only the preview.
      { canWrite: dbClientGetsDefaultDashboardSave(entry) }
    ), entry.agentCode),
    ...(entry.agentCode ? { agentCode: entry.agentCode } : {}),
  };
}

export interface ResolvedScope {
  scope: AuthScope;
  /** Id de la llave en la base (para marcar el último uso); ausente si vino del archivo. */
  dbKeyId?: number;
}

/**
 * Resuelve el alcance mirando las llaves de la BASE y las del ARCHIVO. Recorre
 * SIEMPRE las dos listas completas (sin cortocircuito) para no filtrar por
 * tiempo dónde está la llave. Si la misma llave estuviera en ambas, gana la de
 * la base.
 */
export function resolveScopeCombined(
  token: string | null,
  fileKeys: ApiKeyEntry[],
  dbEntries: readonly DbApiKeyEntry[]
): ResolvedScope | null {
  if (!token) return null;

  const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
  let dbMatch: DbApiKeyEntry | null = null;
  for (const entry of dbEntries) {
    if (safeEqualHash(tokenHash, entry.keyHash)) dbMatch = entry;
  }
  const fileScope = resolveScope(token, fileKeys);

  if (dbMatch) return { scope: scopeFromDbEntry(dbMatch), dbKeyId: dbMatch.keyId };
  if (fileScope) return { scope: fileScope };
  return null;
}
