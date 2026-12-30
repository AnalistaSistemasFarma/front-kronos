import 'server-only';
import { useGetMicrosoftToken as getMicrosoftToken } from '../../components/microsoft-365/useGetMicrosoftToken';
import { downloadChatAttachment, uploadChatAttachments, type UploadedChatAttachment } from '../chat/attachmentStorage';
import { sql, withMssqlPool } from '../mssqlPool';
import { listOneDriveFolderFiles } from '../onedrive/graphFolderUpload';
import { oneDriveRoot } from '../onedrive/root';
import { assembleAgentReply, isJsonAttachment } from '../sales/pdfOrder';
import { sapLogout, type SapSession } from '../sap/serviceLayer';
import { finishStep, startStep } from '../workflow-sap/executionLog';
import { advanceSequentialTask } from '../workflow/advanceSequentialTask.js';
import { companyOf, createLegalizationDraft, loadLegalization, READ_ACTION, saveRows, type Legalization } from './draftService';
import { agentContext, agentReadingInstruction, CONTEXT_FILE_NAME, fillGaps, isAcceptedInvoiceFile, parseReading } from './invoiceReading';
import { readingWarnings, savedWarnings } from './readingWarnings';
import { legalizationTotal, tableRowsFromInvoices } from './requestTable';
import { loginLegalizationCompany, lookUpInvoices, readCatalog, readPersonHistory } from './sapCatalog';

/**
 * Task of the AI agent that reads the invoices of a legalization. The agent task dispatch (lib/agent-dispatch) sends it
 * when the task arrives, like any other task of an agent. Here the message carries the invoices and what SAP knows, and
 * the answer comes back as data: any agent can do it, without tools or permissions of its own. SynerLink saves the
 * table, creates the SAP draft and closes the task.
 */

export interface TaskMessage {
  body: string;
  attachments: UploadedChatAttachment[];
}

/** Times that SAP or the files may fail before accounting goes on without the reading. */
const MAX_FAILURES = 5;
const RETRY_MS = 60_000;
const NO_FILES = 'La solicitud no tiene facturas adjuntas en PDF, Word o imagen.';

async function withSap<T>(legalization: Legalization, work: (sap: SapSession, companyName: string) => Promise<T>): Promise<T> {
  const company = await companyOf(legalization.idCompany);
  if (!company) throw new Error('La empresa no tiene conexión activa con SAP.');
  const sap = await loginLegalizationCompany(company);
  try {
    return await work(sap, company.companyName);
  } finally {
    await sapLogout(sap).catch(() => undefined);
  }
}

async function invoiceFiles(requestId: number): Promise<UploadedChatAttachment[]> {
  const token = await getMicrosoftToken();
  if (!token) throw new Error('No Microsoft Graph token');
  const files = await listOneDriveFolderFiles(token, [oneDriveRoot(), 'TEC', 'SG', `Request-${requestId}`]);
  // The same file of the request, not a copy: the attachment of the chat only points at it.
  return files
    .filter((f) => isAcceptedInvoiceFile(f.name))
    .map((f) => ({ file_name: f.name, content_type: null, size_bytes: f.size ?? 0, onedrive_item_id: f.id, web_url: f.webUrl ?? null }));
}

/**
 * Message of the dispatch when the task reads invoices. Null for any other task: it gets the usual message. `closed`
 * when there is nothing to read: the task ends here and accounting sees why.
 */
export async function readingMessage(info: { idDispatch: number; idRequest: number; idTask: number; idTaskRequest: number; idConversation: number }): Promise<TaskMessage | 'closed' | null> {
  const legalization = await loadLegalization(info.idRequest);
  if (legalization?.taskTemplateId !== info.idTask) return null;
  const files = await invoiceFiles(info.idRequest);
  if (!files.length) {
    await finishWithProblem(info.idRequest, info.idTaskRequest, NO_FILES);
    return 'closed';
  }
  const { catalog, history } = await withSap(legalization, async (sap, companyName) => ({
    catalog: await readCatalog(sap, companyName),
    history: await readPersonHistory(sap, legalization.creditor),
  }));
  const context = new Blob([JSON.stringify(agentContext(catalog, '', history))], { type: 'application/json' });
  const [uploaded] = await uploadChatAttachments(info.idConversation, [{ fileName: CONTEXT_FILE_NAME, contentType: 'application/json', size: context.size, blob: context }]);
  return {
    body: [
      `**Despacho automático ${info.idDispatch}.** Lectura de facturas de la solicitud ${info.idRequest} (tarea ${info.idTaskRequest}).`,
      '',
      agentReadingInstruction(catalog.companyName, files.map((f) => f.file_name), ''),
    ].join('\n'),
    attachments: [...files, uploaded],
  };
}

/** Closes the task as its agent and gives the turn to the next one. False when somebody already closed it. */
async function finishTask(taskRequestId: number, resolution: string): Promise<boolean> {
  return withMssqlPool(async (pool) => {
    type Closed = { id_request_general: number; id_task: number; id_process_category: number; display_order: number | null; subject_request: string | null };
    const r = await pool.request().input('t', sql.Int, taskRequestId).input('res', sql.NVarChar(sql.MAX), resolution).query<Closed>(`
      DECLARE @closed TABLE (id INT);
      UPDATE task_request_general
      SET id_status = 2, resolution = @res, id_executor_final = id_assigned, date_resolution = GETDATE(), end_date = GETDATE(), start_date = COALESCE(start_date, GETDATE())
      OUTPUT INSERTED.id INTO @closed
      WHERE id = @t AND id_status NOT IN (2, 3);
      SELECT t.id_request_general, t.id_task, tpc.id_process_category, tpc.display_order, rg.subject_request
      FROM @closed c
      INNER JOIN task_request_general t ON t.id = c.id
      INNER JOIN task_process_category tpc ON tpc.id = t.id_task
      INNER JOIN requests_general rg ON rg.id = t.id_request_general;`);
    const closed = r.recordset[0];
    if (!closed) return false;
    await advanceSequentialTask(pool, closed);
    return true;
  });
}

const logReading = (requestId: number, taskRequestId: number) =>
  startStep({ idRequest: requestId, idTaskRequest: taskRequestId, stepKind: 'system', stepName: 'Lectura de facturas', actionKey: READ_ACTION, triggeredBy: 'server' });

/** Accounting does not wait for an agent that could not read: it gets its task and the reason. */
export async function finishWithProblem(requestId: number, taskRequestId: number, problem: string): Promise<void> {
  await finishStep(await logReading(requestId, taskRequestId), { status: 'error', error: problem });
  await finishTask(taskRequestId, `No se leyeron las facturas. ${problem}`);
}

async function applyReading(requestId: number, taskRequestId: number, agentName: string, json: string): Promise<void> {
  const legalization = await loadLegalization(requestId);
  if (!legalization) return;
  const read = await withSap(legalization, async (sap, companyName) => {
    const catalog = await readCatalog(sap, companyName);
    let invoices;
    try {
      invoices = parseReading(json, catalog);
    } catch (error) {
      return { problem: (error as Error).message };
    }
    if (!invoices.length) return { problem: `${agentName} no encontró facturas en los archivos.` };
    const known = await lookUpInvoices(sap, invoices.filter((i) => i.supplierNit).map(({ supplierNit, documentNumber }) => ({ supplierNit, documentNumber })));
    const complete = fillGaps(invoices, await readPersonHistory(sap, legalization.creditor), known.suppliers, catalog);
    return { rows: tableRowsFromInvoices(complete, legalization.columns, catalog), warnings: readingWarnings(complete, catalog, known.recorded), count: complete.length };
  });
  if ('problem' in read) return finishWithProblem(requestId, taskRequestId, read.problem ?? '');
  await saveRows(legalization, read.rows);
  await finishStep(await logReading(requestId, taskRequestId), { status: 'ok', responseSummary: savedWarnings(read.warnings) });
  // Before closing: accounting receives its task with the draft already in SAP.
  await createLegalizationDraft(requestId, 'server');
  const total = Math.round(legalizationTotal(legalization.columns, read.rows)).toLocaleString('es-CO');
  await finishTask(taskRequestId, `${agentName} leyó ${read.count} ${read.count === 1 ? 'factura' : 'facturas'} por $ ${total}.`);
}

interface OpenReading {
  id_dispatch: number;
  id_request_general: number;
  id_task_request: number;
  id_message: number;
  id_conversation: number;
  agent_name: string;
}

const working = new Set<number>();
const failures = new Map<number, { count: number; retryAt: number }>();

/** True when the caller should stop trying. */
export function countFailure(idDispatch: number, now = Date.now()): boolean {
  const count = (failures.get(idDispatch)?.count ?? 0) + 1;
  failures.set(idDispatch, { count, retryAt: now + RETRY_MS });
  return count >= MAX_FAILURES;
}

async function collectOne(reading: OpenReading): Promise<void> {
  type Reply = { id: number; body: string; file_name: string | null; content_type: string | null; onedrive_item_id: string | null };
  const replies = await withMssqlPool(async (pool) =>
    (await pool.request().input('c', sql.Int, reading.id_conversation).input('m', sql.Int, reading.id_message).query<Reply>(`
      SELECT m.id, m.body, a.file_name, a.content_type, a.onedrive_item_id
      FROM dbo.chat_message m LEFT JOIN dbo.chat_attachment a ON a.id_message = m.id
      WHERE m.id_conversation = @c AND m.id > @m AND m.role = N'agent'
      ORDER BY m.id, a.id;`)).recordset
  );
  let json = '';
  for (const file of replies.filter((r) => r.onedrive_item_id && isJsonAttachment({ fileName: r.file_name, contentType: r.content_type }))) {
    const content = await downloadChatAttachment(file.onedrive_item_id!);
    const attached = assembleAgentReply([content?.stream ? await new Response(content.stream).text() : '']);
    if (attached.status === 'ok') json = attached.json;
  }
  if (!json) {
    const bodies = [...new Map(replies.map((r) => [r.id, r.body ?? ''])).values()];
    const reply = assembleAgentReply(bodies);
    if (reply.status !== 'ok') return; // Still working, or it only said what it is going to do.
    json = reply.json;
  }
  await applyReading(reading.id_request_general, reading.id_task_request, reading.agent_name, json);
}

/** Answers of the agents to their reading tasks. The dispatch loop calls it in every round; it never throws. */
export async function collectReadings(): Promise<void> {
  const open = await withMssqlPool(async (pool) =>
    (await pool.request().query<OpenReading>(`
      SELECT d.id_dispatch, d.id_request_general, d.id_task_request, d.id_message, m.id_conversation, a.display_name AS agent_name
      FROM dbo.agent_task_dispatch d
      INNER JOIN dbo.chat_message m ON m.id = d.id_message
      INNER JOIN dbo.agent a ON a.id_agent = d.id_agent
      WHERE d.closed_at IS NULL
        AND EXISTS (SELECT 1 FROM process_form_field f WHERE f.id_process_category = d.id_process_category AND f.active = 1 AND f.field_type = N'table'
                    AND CASE WHEN ISJSON(f.config_json) = 1 THEN JSON_VALUE(f.config_json, '$.filledAtTask') END = CAST(d.id_task AS NVARCHAR(12)))
        AND EXISTS (SELECT 1 FROM dbo.chat_message r WHERE r.id_conversation = m.id_conversation AND r.id > m.id AND r.role = N'agent');`)).recordset
  ).catch((error) => {
    console.error('Legalizations: could not look for the readings:', error);
    return [];
  });
  await Promise.all(open.map(async (reading) => {
    const id = Number(reading.id_dispatch);
    if (working.has(id) || (failures.get(id)?.retryAt ?? 0) > Date.now()) return;
    working.add(id);
    try {
      await collectOne(reading);
      failures.delete(id);
    } catch (error) {
      console.error(`Legalizations: could not apply the reading of request ${reading.id_request_general}:`, error);
      if (countFailure(id)) await finishWithProblem(reading.id_request_general, reading.id_task_request, 'SAP no respondió al guardar la lectura.').catch(() => undefined);
    } finally {
      working.delete(id);
    }
  }));
}

/** Gives the reading to the agent again, or for the first time in a request that never had the task. False without an agent. */
export async function requestReading(legalization: Legalization): Promise<boolean> {
  return withMssqlPool(async (pool) => {
    const r = await pool.request().input('r', sql.Int, legalization.requestId).input('t', sql.Int, legalization.taskTemplateId).query(`
      UPDATE task_request_general SET id_status = 4, resolution = NULL, date_resolution = NULL, end_date = NULL, id_executor_final = NULL
      WHERE id_request_general = @r AND id_task = @t AND id_status IN (2, 3);
      IF NOT EXISTS (SELECT 1 FROM task_request_general WHERE id_request_general = @r AND id_task = @t)
        INSERT INTO task_request_general (id_request_general, id_task, id_status, id_assigned)
        SELECT TOP 1 @r, @t, 4, u.id_user FROM user_task_request_general u WHERE u.id_task = @t;
      SELECT COUNT(*) AS n FROM task_request_general WHERE id_request_general = @r AND id_task = @t AND id_status NOT IN (2, 3) AND id_assigned IS NOT NULL;`);
    return Number((r.recordset[0] as { n: number } | undefined)?.n ?? 0) > 0;
  });
}
