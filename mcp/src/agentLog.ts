/**
 * Agent steps in the workflow execution history (dbo.workflow_execution_log, step_kind 'agent').
 *
 * Two ways to record:
 * - Automatic: after a write tool runs with an agent key (scope.agentCode), withAudit calls
 *   recordAgentToolStep. It stores what went in (sanitized params) and what came out (result).
 * - Explicit: the kronos_log_agent_decision tool, where the agent states what it read, what it
 *   extracted and what it decided, with its reasons.
 *
 * Never breaks the tool: any error is logged to the console and swallowed.
 * Never stores file contents (base64) or secrets; long texts are trimmed.
 */
import { Prisma } from './db.js';
import { executeWrite, type TxClient } from './write.js';
import type { AuthScope } from './auth.js';

/** MCP tools of this module; seeded by prisma/manual/2026-12-21-agent-execution-log-*.sql. */
export const AGENT_LOG_TOOLS = ['kronos_log_agent_decision'] as const;

const MAX_SUMMARY = 2000;
const MAX_DETAIL = 200_000;
const MAX_STRING = 4000;

/** Write tools recorded automatically, with a readable step name. */
export const AGENT_LOGGED_TOOLS: Record<string, string> = {
  kronos_resolve_task: 'Resolvió la tarea',
  kronos_set_request_fields: 'Llenó campos del formulario',
  kronos_upload_attachment: 'Adjuntó un documento',
  kronos_delete_attachment: 'Eliminó un adjunto',
  kronos_add_note: 'Escribió una nota',
  kronos_create_request: 'Creó la solicitud',
};

/** Params safe to store: drops file contents and trims long strings. */
export function sanitizeForLog(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING - 1)}…` : value;
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (depth > 6) return '[…]';
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => sanitizeForLog(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (/base64|content$|password|secret|token|apikey/i.test(k)) {
      out[k] = typeof v === 'string' ? `[omitted, ${v.length} chars]` : '[omitted]';
      continue;
    }
    out[k] = sanitizeForLog(v, depth + 1);
  }
  return out;
}

function trimText(value: unknown, max: number): string | null {
  if (value == null) return null;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const num = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** Request, task instance and user that a write tool touched, from its params and result. */
export function locateToolStep(
  tool: string,
  params: Record<string, unknown>,
  result: Record<string, unknown> | null
): { idRequest: number | null; idTaskRequest: number | null; idUser: string | null; idCompany: number | null } {
  const r = result ?? {};
  const idRequest =
    num(r.id_request) ?? num(r.id_request_general) ?? num(params.requestId) ??
    (tool === 'kronos_upload_attachment' || tool === 'kronos_delete_attachment'
      ? params.kind === 'request' || params.kind === undefined ? num(r.id) : null
      : null);
  const idTaskRequest = tool === 'kronos_resolve_task' ? num(params.taskId) : null;
  const user = params.executorUserId ?? params.authorUserId ?? params.requesterUserId ?? null;
  return {
    idRequest,
    idTaskRequest,
    idUser: typeof user === 'string' && user.trim() ? user.trim().slice(0, 50) : null,
    idCompany: num(r.id_company),
  };
}

export interface AgentStepRow {
  idRequest: number;
  idTaskRequest?: number | null;
  stepName: string;
  status: 'ok' | 'error' | 'skipped';
  agentCode: string;
  idUser?: string | null;
  idCompany?: number | null;
  actionKey?: string | null;
  requestSummary?: unknown;
  responseSummary?: unknown;
  error?: string | null;
  detail?: unknown;
  /** Companies the key may touch; null = all. The step is only stored for a request in scope. */
  companyIds?: number[] | null;
}

/** Inserts one agent step. Runs inside the given transaction, or opens its own. */
export async function insertAgentStep(row: AgentStepRow, tx?: TxClient): Promise<number | null> {
  const run = async (t: TxClient): Promise<number | null> => {
    const rows = await t.$queryRaw<{ id: bigint | number }[]>(Prisma.sql`
      INSERT INTO dbo.workflow_execution_log
        (id_request_general, id_task_request, id_task, step_kind, step_name, action_key, triggered_by,
         id_user, status, attempt, id_company, request_summary, response_summary, error, finished_at,
         agent_code, detail_json)
      OUTPUT INSERTED.id
      SELECT ${row.idRequest}, ${row.idTaskRequest ?? null},
             (SELECT trg.id_task FROM task_request_general trg WHERE trg.id = ${row.idTaskRequest ?? null}),
             N'agent', ${row.stepName.slice(0, 200)}, ${row.actionKey?.slice(0, 50) ?? null}, N'server',
             ${row.idUser ?? null}, ${row.status}, 1,
             COALESCE(${row.idCompany ?? null}, (SELECT rg.id_company FROM requests_general rg WHERE rg.id = ${row.idRequest})),
             ${trimText(row.requestSummary, MAX_SUMMARY)}, ${trimText(row.responseSummary, MAX_SUMMARY)},
             ${trimText(row.error, 1000)}, SYSUTCDATETIME(), ${row.agentCode.slice(0, 50)},
             ${trimText(row.detail, MAX_DETAIL)}
      WHERE EXISTS (
        SELECT 1 FROM requests_general rq
        WHERE rq.id = ${row.idRequest}
          AND (${row.companyIds == null ? 1 : 0} = 1
               OR rq.id_company IN (${Prisma.join(row.companyIds?.length ? row.companyIds : [-1])}))
      )
    `);
    const id = rows[0]?.id;
    return id == null ? null : Number(id);
  };
  return tx ? run(tx) : executeWrite(run);
}

/**
 * Automatic record of a write tool run by an agent key. Called by withAudit after the tool
 * finishes (ok or error). Does nothing for non-agent keys or tools outside AGENT_LOGGED_TOOLS.
 */
export async function recordAgentToolStep(
  scope: AuthScope,
  tool: string,
  params: unknown,
  outcome: { result?: unknown; error?: string }
): Promise<void> {
  try {
    const agentCode = scope.agentCode;
    const stepName = AGENT_LOGGED_TOOLS[tool];
    if (!agentCode || !stepName) return;
    const p = (params && typeof params === 'object' ? params : {}) as Record<string, unknown>;
    const r = (outcome.result && typeof outcome.result === 'object' ? outcome.result : null) as Record<string, unknown> | null;
    const where = locateToolStep(tool, p, r);
    if (!where.idRequest) return;
    const input = sanitizeForLog(p);
    const output = sanitizeForLog(r);
    await insertAgentStep({
      idRequest: where.idRequest,
      idTaskRequest: where.idTaskRequest,
      stepName,
      status: outcome.error ? 'error' : 'ok',
      agentCode,
      idUser: where.idUser,
      idCompany: where.idCompany,
      actionKey: tool,
      requestSummary: input,
      responseSummary: output,
      error: outcome.error ?? null,
      detail: { tool, input, output, error: outcome.error ?? null },
      companyIds: scope.allCompanies ? null : scope.companyIds,
    });
  } catch (e) {
    console.error('[agentLog] could not record the agent step:', e);
  }
}
