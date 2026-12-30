import 'server-only';
import { getPool, sql } from '../mssqlPool';
import { collectReadings, countFailure, finishWithProblem, isReadingTask, readingMessage, type TaskMessage } from '../legalizations/readingTask';
import { orionInternalTaskSql } from '../orion/internalTasks';
import { alertPayload, dispatchMessage, reasonText } from './message';
import type {
  AgentContext,
  AttentionReason,
  DispatchAction,
  DispatchSettings,
  DispatchStatus,
  OpenDispatch,
} from './rules';

/**
 * SQL side of the agent task dispatch (tables agent_task_dispatch*, script
 * prisma/manual/2026-12-22-agent-task-dispatch-*.sql).
 *
 * The committed task_request_general row is the durable record of an activation: whatever created
 * or reopened it, the next read finds it. Every state change is conditional on the previous state,
 * and the message is inserted in the same transaction, so nothing is delivered twice.
 *
 * The clocks of the database and of this process may differ by minutes. The rules only see the clock
 * of this process: loadWork converts the dates that SQL wrote (SYSUTCDATETIME). These columns already
 * have it: next_attempt_at, started_at, last_activity_at, resume_at, and the chat indicators.
 */

export interface StoredSettings extends DispatchSettings {
  enabled: boolean;
  environmentLabel: string;
  /** Wait after the request is created: the form uploads its attachments right after the insert. */
  settleSeconds: number;
  maxPerRequestDay: number;
  maxPerAgentHour: number;
  alertUserId: string | null;
  alertPrefix: string | null;
  alertDailyLimit: number | null;
}

export interface AgentWork {
  idAgent: number;
  context: AgentContext;
  open: OpenDispatch[];
}

export interface PushAlert {
  email: string;
  payload: { title: string; body: string; url: string };
}

/** What the loop needs; the tests use an in-memory version. */
export interface DispatchStore {
  readSettings(): Promise<StoredSettings | null>;
  acquireLease(owner: string, seconds: number): Promise<boolean>;
  syncClosures(): Promise<number>;
  enqueue(settings: StoredSettings): Promise<{ created: number; alerts: PushAlert[] }>;
  loadWork(): Promise<AgentWork[]>;
  apply(action: DispatchAction, settings: StoredSettings): Promise<PushAlert | null>;
  /** Tasks whose answer SynerLink applies by itself. It does not delay the round. */
  collectReplies?(): void;
}

const OPEN_TASK = '(2, 3)';
/** Resolved, cancelled, draft and returned requests never activate an agent. */
const CLOSED_REQUEST = '(2, 3, 6, 7)';

export function isMissingTable(error: unknown): boolean {
  return (error as { number?: number } | null)?.number === 208;
}

type Tx = sql.Transaction;

async function inTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = new sql.Transaction(await getPool());
  await tx.begin();
  try {
    const out = await fn(tx);
    await tx.commit();
    return out;
  } catch (error) {
    await tx.rollback().catch(() => undefined);
    throw error;
  }
}

interface DispatchInfo {
  id_dispatch: number;
  id_request_general: number;
  id_task_request: number;
  id_task: number;
  id_process_category: number;
  id_agent: number;
  id_user: string;
  id_conversation: number | null;
  id_company: number | null;
  agent_name: string;
  task_name: string;
  process_name: string;
  process_alert_user: string | null;
}

async function readInfo(tx: Tx, idDispatch: number): Promise<DispatchInfo | null> {
  const r = await new sql.Request(tx).input('id', sql.BigInt, idDispatch).query<DispatchInfo>(`
    SELECT d.id_dispatch, d.id_request_general, d.id_task_request, d.id_task, d.id_process_category, d.id_agent,
           da.id_user, da.id_conversation, rg.id_company, a.display_name AS agent_name,
           tpc.task AS task_name, pc.process AS process_name, dp.alert_user_id AS process_alert_user
    FROM dbo.agent_task_dispatch d
    INNER JOIN dbo.agent_task_dispatch_agent da ON da.id_agent = d.id_agent
    INNER JOIN dbo.agent a ON a.id_agent = d.id_agent
    INNER JOIN dbo.requests_general rg ON rg.id = d.id_request_general
    INNER JOIN dbo.task_process_category tpc ON tpc.id = d.id_task
    INNER JOIN dbo.process_category pc ON pc.id = d.id_process_category
    LEFT JOIN dbo.agent_task_dispatch_process dp ON dp.id_process_category = d.id_process_category
    WHERE d.id_dispatch = @id`);
  return r.recordset[0] ?? null;
}

/** One line in the execution history of the request. */
async function logStep(tx: Tx, info: DispatchInfo, text: string, error: string | null = null): Promise<void> {
  await new sql.Request(tx)
    .input('request', sql.Int, info.id_request_general)
    .input('taskRequest', sql.Int, info.id_task_request)
    .input('task', sql.Int, info.id_task)
    .input('name', sql.NVarChar(200), `${info.agent_name}: ${text}`.slice(0, 200))
    .input('status', sql.NVarChar(20), error ? 'error' : 'ok')
    .input('company', sql.Int, info.id_company)
    .input('error', sql.NVarChar(1000), error).query(`
      INSERT INTO dbo.workflow_execution_log
        (id_request_general, id_task_request, id_task, step_kind, step_name, action_key, triggered_by,
         status, attempt, id_company, error, finished_at)
      VALUES (@request, @taskRequest, @task, N'system', @name, N'agent.dispatch', N'server',
              @status, 1, @company, @error, SYSUTCDATETIME())`);
}

/** Records the alert (bell) once per dispatch, under the daily limit. The push goes after the commit. */
async function raiseAlert(
  tx: Tx,
  info: DispatchInfo,
  settings: StoredSettings,
  reason: AttentionReason | 'quota_far',
  resumeAt: Date | null
): Promise<PushAlert | null> {
  const userId = info.process_alert_user ?? settings.alertUserId;
  if (!userId) return null;
  const claimed = await new sql.Request(tx)
    .input('id', sql.BigInt, info.id_dispatch)
    .input('limit', sql.Int, settings.alertDailyLimit)
    .input('user', sql.NVarChar(450), userId).query<{ email: string }>(`
      UPDATE dbo.agent_task_dispatch SET alerted_at = SYSUTCDATETIME()
      WHERE id_dispatch = @id AND alerted_at IS NULL
        AND (@limit IS NULL OR (SELECT COUNT(*) FROM dbo.agent_task_dispatch x
                                WHERE x.alerted_at > DATEADD(HOUR, -24, SYSUTCDATETIME())) < @limit);
      IF @@ROWCOUNT = 1 SELECT email FROM dbo.[user] WHERE id = @user AND isActive = 1 AND email IS NOT NULL;`);
  const email = claimed.recordset?.[0]?.email;
  if (!email) return null;
  const payload = alertPayload({
    prefix: settings.alertPrefix,
    agentName: info.agent_name,
    idRequest: info.id_request_general,
    taskName: info.task_name,
    reason,
    resumeAt,
  });
  await new sql.Request(tx)
    .input('email', sql.NVarChar(255), email)
    .input('title', sql.NVarChar(255), payload.title)
    .input('body', sql.NVarChar(sql.MAX), payload.body)
    .input('url', sql.NVarChar(500), payload.url)
    .query('INSERT INTO dbo.notifications (email, title, body, url) VALUES (@email, @title, @body, @url)');
  return { email, payload };
}

async function readSettings(): Promise<StoredSettings | null> {
  try {
    const r = await (await getPool()).request().query('SELECT * FROM dbo.agent_task_dispatch_setting WHERE id_setting = 1');
    const s = r.recordset[0];
    if (!s) return null;
    return {
      enabled: Boolean(s.enabled),
      environmentLabel: s.environment_label,
      responseTimeoutMinutes: s.response_timeout_minutes,
      resendAfterMinutes: s.resend_after_minutes,
      quotaFarHours: s.quota_far_hours,
      quotaProbeMinutes: s.quota_probe_minutes,
      settleSeconds: s.settle_seconds,
      maxPerRequestDay: s.max_per_request_day,
      maxPerAgentHour: s.max_per_agent_hour,
      alertUserId: s.alert_user_id,
      alertPrefix: s.alert_prefix,
      alertDailyLimit: s.alert_daily_limit,
    };
  } catch (error) {
    if (isMissingTable(error)) return null;
    throw error;
  }
}

/** Only one process works at a time (blue/green keeps two alive for a moment). */
async function acquireLease(owner: string, seconds: number): Promise<boolean> {
  const r = await (await getPool()).request()
    .input('owner', sql.NVarChar(100), owner)
    .input('seconds', sql.Int, seconds).query(`
      UPDATE dbo.agent_task_dispatch_setting
      SET lease_owner = @owner, lease_until = DATEADD(SECOND, @seconds, SYSUTCDATETIME())
      WHERE id_setting = 1 AND enabled = 1
        AND (lease_owner = @owner OR lease_until IS NULL OR lease_until < SYSUTCDATETIME())`);
  return r.rowsAffected[0] === 1;
}

/**
 * Closes the dispatches whose task is no longer the agent's open task, and withdraws a message
 * the agent has not picked up yet.
 */
async function syncClosures(): Promise<number> {
  return inTransaction(async (tx) => {
    const r = await new sql.Request(tx).query<{ n: number }>(`
      DECLARE @closed TABLE (id_message INT NULL);
      UPDATE d SET
        status = CASE WHEN t.id_status = 2 AND t.id_task = d.id_task THEN N'completed' ELSE N'cancelled' END,
        closed_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME()
      OUTPUT INSERTED.id_message INTO @closed
      FROM dbo.agent_task_dispatch d
      INNER JOIN dbo.agent_task_dispatch_agent da ON da.id_agent = d.id_agent
      LEFT JOIN dbo.task_request_general t ON t.id = d.id_task_request
      LEFT JOIN dbo.requests_general rg ON rg.id = d.id_request_general
      LEFT JOIN dbo.agent_task_dispatch_process dp ON dp.id_process_category = d.id_process_category
      WHERE d.closed_at IS NULL
        AND (t.id IS NULL OR t.id_status IN ${OPEN_TASK} OR t.id_task <> d.id_task
             OR ISNULL(t.id_assigned, N'') <> da.id_user
             OR rg.status_req IN ${CLOSED_REQUEST}
             OR (d.status = N'pending' AND (da.enabled = 0 OR ISNULL(dp.enabled, 0) = 0)));
      UPDATE m SET delivered_at = SYSUTCDATETIME()
      FROM dbo.chat_message m INNER JOIN @closed c ON c.id_message = m.id
      WHERE m.delivered_at IS NULL;
      SELECT COUNT(*) AS n FROM @closed;`);
    return r.recordset[0]?.n ?? 0;
  });
}

const ACTIVE_FOR_AGENT = (hint: string) => `
  FROM dbo.agent_task_dispatch_agent da${hint}
  INNER JOIN dbo.task_request_general t${hint} ON t.id_assigned = da.id_user AND t.id_status NOT IN ${OPEN_TASK}
  INNER JOIN dbo.task_process_category tpc${hint} ON tpc.id = t.id_task
  INNER JOIN dbo.agent_task_dispatch_process dp${hint} ON dp.id_process_category = tpc.id_process_category AND dp.enabled = 1
  INNER JOIN dbo.requests_general rg${hint} ON rg.id = t.id_request_general AND rg.status_req NOT IN ${CLOSED_REQUEST}
  WHERE da.enabled = 1
    AND ISNULL(tpc.task_kind, N'normal') NOT IN (N'sap_executor', N'doc_template')
    AND NOT EXISTS (SELECT 1 FROM dbo.agent_task_dispatch o${hint} WHERE o.id_task_request = t.id AND o.closed_at IS NULL)`;

async function enqueue(settings: StoredSettings): Promise<{ created: number; alerts: PushAlert[] }> {
  // Cheap scan that never blocks a user; each candidate is read again as committed data below.
  const found = await (await getPool()).request()
    .query<{ id: number }>(`SELECT TOP 50 t.id ${ACTIVE_FOR_AGENT(' WITH (NOLOCK)')} ORDER BY t.id`);
  let created = 0;
  const alerts: PushAlert[] = [];
  for (const { id } of found.recordset) {
    const alert = await inTransaction(async (tx) => {
      const r = await new sql.Request(tx)
        .input('id', sql.Int, id)
        .input('settle', sql.Int, settings.settleSeconds)
        .input('perRequest', sql.Int, settings.maxPerRequestDay)
        .input('perAgent', sql.Int, settings.maxPerAgentHour)
        .input('now', sql.DateTime2(3), new Date())
        .query<{ id_dispatch: number; status: string; reason: AttentionReason | null }>(`
          INSERT INTO dbo.agent_task_dispatch
            (id_request_general, id_task_request, id_task, id_process_category, id_agent, activation_no, status, reason, attention_at, next_attempt_at)
          OUTPUT INSERTED.id_dispatch, INSERTED.status, INSERTED.reason
          SELECT x.id_request_general, x.id, x.id_task, x.id_process_category, x.id_agent, x.activation_no,
                 CASE WHEN x.reason IS NULL THEN N'pending' ELSE N'needs_attention' END, x.reason,
                 CASE WHEN x.reason IS NULL THEN NULL ELSE SYSUTCDATETIME() END,
                 -- created_at is local server time, so the age is measured with GETDATE().
                 CASE WHEN x.request_age BETWEEN 0 AND @settle - 1
                      THEN DATEADD(SECOND, @settle - x.request_age, @now) END
          FROM (
            SELECT t.id_request_general, t.id, t.id_task, tpc.id_process_category, da.id_agent,
              CASE WHEN rg.created_at > DATEADD(DAY, -1, GETDATE()) THEN DATEDIFF(SECOND, rg.created_at, GETDATE()) END AS request_age,
              1 + (SELECT COUNT(*) FROM dbo.agent_task_dispatch p WHERE p.id_task_request = t.id) AS activation_no,
              CASE
                WHEN tpc.is_authorization = 1 OR tpc.task_kind = N'authorization' OR ${orionInternalTaskSql('t', 'tpc')}
                  THEN N'human_only'
                WHEN (SELECT COUNT(*) FROM dbo.agent_task_dispatch q WHERE q.id_request_general = t.id_request_general
                        AND q.created_at > DATEADD(HOUR, -24, SYSUTCDATETIME())) >= @perRequest
                  OR (SELECT COUNT(*) FROM dbo.agent_task_dispatch h WHERE h.id_agent = da.id_agent
                        AND h.created_at > DATEADD(HOUR, -1, SYSUTCDATETIME())) >= @perAgent
                  THEN N'loop_limit'
              END AS reason
            ${ACTIVE_FOR_AGENT('')} AND t.id = @id
          ) x`);
      const row = r.recordset[0];
      if (!row) return null;
      created += 1;
      if (!row.reason) return null;
      const info = await readInfo(tx, row.id_dispatch);
      if (!info) return null;
      await logStep(tx, info, 'requiere atención', reasonText(row.reason));
      return raiseAlert(tx, info, settings, row.reason, null);
    });
    if (alert) alerts.push(alert);
  }
  return { created, alerts };
}

/** A smaller change is only the time of the query. A stable value keeps equal dates equal in every round. */
const CLOCK_TOLERANCE_MS = 2_000;
let clockOffsetMs = 0;

/** Converts dates written by SQL to the clock of this process. `dbNow` was just read from SQL. */
function fromDbClock(dbNow: Date): <T extends Date | null>(date: T) => T {
  const measured = Date.now() - dbNow.getTime();
  if (Math.abs(measured - clockOffsetMs) > CLOCK_TOLERANCE_MS) clockOffsetMs = measured;
  return <T extends Date | null>(date: T) => (date && new Date(date.getTime() + clockOffsetMs)) as T;
}

async function loadWork(): Promise<AgentWork[]> {
  const pool = await getPool();
  const rows = await pool.request().query(`
    SELECT d.*, m.delivered_at, dp.response_timeout_minutes,
      (SELECT MAX(l.started_at) FROM dbo.workflow_execution_log l
       WHERE l.id_request_general = d.id_request_general AND l.step_kind = N'agent' AND l.agent_code = a.code) AS request_activity_at
    FROM dbo.agent_task_dispatch d
    INNER JOIN dbo.agent_task_dispatch_agent da ON da.id_agent = d.id_agent AND da.enabled = 1
    INNER JOIN dbo.agent_task_dispatch_process dp ON dp.id_process_category = d.id_process_category AND dp.enabled = 1
    INNER JOIN dbo.agent a ON a.id_agent = d.id_agent
    LEFT JOIN dbo.chat_message m ON m.id = d.id_message
    WHERE d.closed_at IS NULL`);
  if (rows.recordset.length === 0) return [];
  const agents = await pool.request().input('now', sql.DateTime2(3), new Date()).query(`
    SELECT da.id_agent, da.last_seen_at, SYSUTCDATETIME() AS db_now,
      q.utilization_5h, q.reset_5h, q.utilization_7d, q.reset_7d, q.overage, q.measured_at,
      s.state, s.label, s.updated_at AS status_at, e.busy AS other_busy, e.updated_at AS other_at
    FROM dbo.agent_task_dispatch_agent da
    LEFT JOIN dbo.chat_agent_quota q ON q.id_agent = da.id_agent
    LEFT JOIN dbo.chat_agent_status s ON s.id_agent = da.id_agent AND s.id_conversation = da.id_conversation
    OUTER APPLY (
      -- Project threads run in another process (the bridge): they do not make the live session busy.
      SELECT MAX(o.updated_at) AS updated_at,
             MAX(CASE WHEN o.state <> N'idle' AND o.updated_at > DATEADD(MINUTE, -10, @now) THEN 1 ELSE 0 END) AS busy
      FROM dbo.chat_agent_status o INNER JOIN dbo.chat_conversation c ON c.id = o.id_conversation
      WHERE o.id_agent = da.id_agent AND c.kind <> N'project' AND o.id_conversation <> ISNULL(da.id_conversation, 0)
    ) e
    WHERE da.enabled = 1`);
  if (agents.recordset.length === 0) return [];
  const local = fromDbClock(agents.recordset[0].db_now);

  const work = new Map<number, AgentWork>();
  for (const a of agents.recordset) {
    work.set(a.id_agent, {
      idAgent: a.id_agent,
      open: [],
      context: {
        lastSeenAt: local(a.last_seen_at),
        quota: a.measured_at
          ? {
              utilization5h: a.utilization_5h,
              reset5h: a.reset_5h,
              utilization7d: a.utilization_7d,
              reset7d: a.reset_7d,
              overage: a.overage,
              measuredAt: a.measured_at,
            }
          : null,
        conversation: a.status_at ? { state: a.state, label: a.label, updatedAt: a.status_at } : null,
        elsewhere: a.other_at ? { busy: Boolean(a.other_busy), updatedAt: a.other_at } : null,
      },
    });
  }
  for (const d of rows.recordset) {
    work.get(d.id_agent)?.open.push({
      id: Number(d.id_dispatch),
      status: d.status as DispatchStatus,
      reason: d.reason,
      createdAt: local(d.created_at),
      notifiedAt: local(d.notified_at),
      deliveredAt: d.delivered_at,
      startedAt: d.started_at,
      lastActivityAt: d.last_activity_at,
      attemptCount: d.attempt_count,
      nextAttemptAt: d.next_attempt_at,
      resendCount: d.resend_count,
      quotaResetAt: d.quota_reset_at,
      resumeAt: d.resume_at,
      resumedAt: local(d.resumed_at),
      attentionAt: local(d.attention_at),
      alertedAt: local(d.alerted_at),
      requestActivityAt: local(d.request_activity_at),
      responseTimeoutMinutes: d.response_timeout_minutes,
    });
  }
  return [...work.values()].filter((w) => w.open.length > 0);
}

async function ensureConversation(tx: Tx, info: DispatchInfo): Promise<number> {
  if (info.id_conversation) return info.id_conversation;
  const r = await new sql.Request(tx)
    .input('user', sql.NVarChar(450), info.id_user)
    .input('agent', sql.Int, info.id_agent)
    .input('title', sql.NVarChar(200), 'Tareas automáticas').query<{ id: number }>(`
      INSERT INTO dbo.chat_conversation (id_user, id_agent, title, kind, created_at, updated_at, archived)
      OUTPUT INSERTED.id
      VALUES (@user, @agent, @title, N'direct', SYSUTCDATETIME(), SYSUTCDATETIME(), 0)`);
  const id = r.recordset[0]!.id;
  await new sql.Request(tx).input('agent', sql.Int, info.id_agent).input('conversation', sql.Int, id)
    .query('UPDATE dbo.agent_task_dispatch_agent SET id_conversation = @conversation WHERE id_agent = @agent');
  return id;
}

async function send(tx: Tx, action: { id: number; resend: boolean }, settings: StoredSettings, own: TaskMessage | null): Promise<void> {
  // Claim first: only one winner, and only while the task is still the agent's open task.
  const claim = await new sql.Request(tx).input('id', sql.BigInt, action.id).query(`
    UPDATE d SET
      ${action.resend
        ? 'resend_count = d.resend_count + 1'
        : "status = N'notified', reason = NULL, notified_at = SYSUTCDATETIME(), attempt_count = d.attempt_count + 1, next_attempt_at = NULL"},
      updated_at = SYSUTCDATETIME()
    FROM dbo.agent_task_dispatch d
    INNER JOIN dbo.agent_task_dispatch_agent da ON da.id_agent = d.id_agent
    INNER JOIN dbo.task_request_general t ON t.id = d.id_task_request
    WHERE d.id_dispatch = @id AND d.closed_at IS NULL
      AND ${action.resend ? "d.status IN (N'notified', N'in_progress')" : "d.status = N'pending'"}
      AND t.id_status NOT IN ${OPEN_TASK} AND t.id_assigned = da.id_user AND t.id_task = d.id_task`);
  if (claim.rowsAffected[0] !== 1) return;
  const info = await readInfo(tx, action.id);
  if (!info) throw new Error(`dispatch ${action.id} has no request data`);
  const conversation = await ensureConversation(tx, info);
  const body = own?.body ?? dispatchMessage({
    idDispatch: info.id_dispatch,
    idRequest: info.id_request_general,
    idTaskRequest: info.id_task_request,
    taskName: info.task_name,
    idProcess: info.id_process_category,
    processName: info.process_name,
    environment: settings.environmentLabel,
    resend: action.resend,
  });
  await new sql.Request(tx)
    .input('id', sql.BigInt, action.id)
    .input('conversation', sql.Int, conversation)
    .input('user', sql.NVarChar(450), info.id_user)
    .input('body', sql.NVarChar(sql.MAX), body).query(`
      DECLARE @message TABLE (id INT);
      INSERT INTO dbo.chat_message (id_conversation, role, body, created_at, id_user_author)
      OUTPUT INSERTED.id INTO @message
      VALUES (@conversation, N'user', @body, SYSUTCDATETIME(), @user);
      UPDATE dbo.chat_conversation SET last_message_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME() WHERE id = @conversation;
      UPDATE dbo.agent_task_dispatch SET id_message = (SELECT id FROM @message) WHERE id_dispatch = @id;`);
  for (const file of own?.attachments ?? []) {
    await new sql.Request(tx)
      .input('id', sql.BigInt, action.id)
      .input('name', sql.NVarChar(500), file.file_name)
      .input('type', sql.NVarChar(200), file.content_type)
      .input('size', sql.Int, file.size_bytes)
      .input('item', sql.NVarChar(500), file.onedrive_item_id)
      .input('url', sql.NVarChar(sql.MAX), file.web_url).query(`
        INSERT INTO dbo.chat_attachment (id_message, file_name, content_type, size_bytes, onedrive_item_id, web_url, created_at)
        SELECT id_message, @name, @type, @size, @item, @url, SYSUTCDATETIME() FROM dbo.agent_task_dispatch WHERE id_dispatch = @id`);
  }
  await logStep(tx, info, action.resend ? 'recordatorio automático de la tarea' : 'avisado automáticamente de la tarea');
}

/**
 * Message of a task that SynerLink prepares itself (files and data), before the transaction because it reads SAP and
 * OneDrive. Null: the usual message. 'skip': nothing to send now.
 */
async function ownMessage({ id: idDispatch, resend }: { id: number; resend: boolean }): Promise<TaskMessage | 'skip' | null> {
  const info = await inTransaction(async (tx) => {
    const found = await readInfo(tx, idDispatch);
    return found && { ...found, id_conversation: await ensureConversation(tx, found) };
  });
  if (!info) return null;
  let reading = false;
  try {
    reading = await isReadingTask(info.id_task);
    if (!reading) return null;
    const message = await readingMessage({
      idDispatch: info.id_dispatch,
      idRequest: info.id_request_general,
      idTask: info.id_task,
      idTaskRequest: info.id_task_request,
      idConversation: info.id_conversation,
    });
    return message === 'closed' ? 'skip' : message;
  } catch (error) {
    // A problem of this task must not stop the tasks of the other agents.
    console.error(`[agent-dispatch] could not prepare the message of dispatch ${idDispatch}:`, error);
    if (resend) return null; // The usual reminder is enough: the first message has the files.
    const stop = countFailure(Number(idDispatch));
    if (stop && !reading) return null; // Not confirmed as a reading: it is sent as usual and nobody closes it here.
    if (stop) await finishWithProblem(info.id_request_general, info.id_task_request, 'SAP no respondió al preparar la lectura.');
    await (await getPool()).request().input('id', sql.BigInt, idDispatch).input('next', sql.DateTime2(3), new Date(Date.now() + 60_000))
      .query('UPDATE dbo.agent_task_dispatch SET next_attempt_at = @next WHERE id_dispatch = @id AND closed_at IS NULL');
    return 'skip';
  }
}

/** Applies one action. A row that changed meanwhile is left alone; the next round decides again. */
async function apply(action: DispatchAction, settings: StoredSettings): Promise<PushAlert | null> {
  const own = action.type === 'send' ? await ownMessage(action) : null;
  if (own === 'skip') return null;
  return inTransaction(async (tx) => {
    const update = async (set: string, where: string, inputs: Record<string, Date | string | null> = {}) => {
      const rq = new sql.Request(tx).input('id', sql.BigInt, action.id);
      for (const [name, value] of Object.entries(inputs)) {
        if (typeof value === 'string') rq.input(name, sql.NVarChar(30), value);
        else rq.input(name, sql.DateTime2(3), value);
      }
      const r = await rq.query(`UPDATE dbo.agent_task_dispatch SET ${set}, updated_at = SYSUTCDATETIME()
                                WHERE id_dispatch = @id AND closed_at IS NULL AND ${where}`);
      return r.rowsAffected[0] === 1;
    };

    switch (action.type) {
      case 'send':
        await send(tx, action, settings, own);
        return null;
      case 'defer':
        await update('attempt_count = attempt_count + 1, next_attempt_at = @next, reason = @reason', "status = N'pending'", {
          next: action.nextAttemptAt,
          reason: action.reason,
        });
        return null;
      case 'activity':
        await update(
          "status = N'in_progress', reason = NULL, started_at = COALESCE(started_at, @at), last_activity_at = @at",
          "status IN (N'notified', N'in_progress', N'needs_attention')",
          { at: action.at }
        );
        return null;
      case 'resume': {
        const done = await update(
          `status = CASE WHEN notified_at IS NULL THEN N'pending' ELSE N'notified' END, reason = NULL,
           resumed_at = SYSUTCDATETIME(), resend_count = 0, next_attempt_at = NULL, quota_reset_at = NULL, resume_at = NULL`,
          "status = N'waiting_quota'"
        );
        const info = done ? await readInfo(tx, action.id) : null;
        if (info) await logStep(tx, info, 'cupo renovado, se reanuda la tarea');
        return null;
      }
      case 'requeue':
        await update("status = N'pending', reason = NULL, next_attempt_at = NULL", "status = N'needs_attention'");
        return null;
      case 'wait_quota': {
        const done = await update(
          "status = N'waiting_quota', reason = NULL, quota_reset_at = @reset, resume_at = @resume",
          "status IN (N'pending', N'notified', N'in_progress', N'waiting_quota', N'needs_attention')",
          { reset: action.resetAt, resume: action.resumeAt }
        );
        const info = done ? await readInfo(tx, action.id) : null;
        if (!info) return null;
        await logStep(tx, info, 'en espera de cupo');
        return action.alert ? raiseAlert(tx, info, settings, 'quota_far', action.resumeAt) : null;
      }
      case 'attention': {
        const done = await update(
          "status = N'needs_attention', reason = @reason, attention_at = SYSUTCDATETIME()",
          "status IN (N'pending', N'notified', N'in_progress')",
          { reason: action.reason }
        );
        const info = done ? await readInfo(tx, action.id) : null;
        if (!info) return null;
        await logStep(tx, info, 'requiere atención', reasonText(action.reason));
        return action.alert ? raiseAlert(tx, info, settings, action.reason, null) : null;
      }
    }
  });
}

export const sqlDispatchStore: DispatchStore = { readSettings, acquireLease, syncClosures, enqueue, loadWork, apply, collectReplies: () => void collectReadings() };
