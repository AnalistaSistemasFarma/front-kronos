import 'server-only';
import { sql, withMssqlPool } from '../mssqlPool';
import { prisma } from '../prisma';
import type { FieldValues, FormField } from '../requests-general/requestForm';
import { parseTableConfig, parseTableValue, TABLE_FIELD_TYPE } from '../requests-general/tableField';
import { sapGet, sapLogout, type SapSession } from '../sap/serviceLayer';
import { finishStep, startStep, type TriggeredBy } from '../workflow-sap/executionLog';
import { buildDraft, CREATE_DRAFT_ACTION, DRAFT_STATES } from './draft';
import { nitDigits } from './invoiceReading';
import { CHECK_SUPPLIERS_ACTION, parseSavedSuppliers, PENDING_SUPPLIERS_FIELD, PENDING_SUPPLIERS_OPTION, savedSuppliers, stillMissingText, suppliersOf, suppliersText, type PendingSupplier } from './pendingSuppliers';
import { columnReader, creditorCode, legalizationFields } from './requestTable';
import { loginLegalizationCompany, lookUpInvoices, readCatalog, readSupplier, type LegalizationCompany } from './sapCatalog';
import { findDraft, readAccountingUse, writeDraft } from './sapDraft';

/** SAP step of the payment request: after the authorization, it leaves the legalization as a draft for accounting. */

const CANCELLED_REQUEST = 3;
const OPEN_TASK = 4;

async function companyOf(requestId: number): Promise<LegalizationCompany | null> {
  const row = await withMssqlPool(async (pool) =>
    (await pool.request().input('r', sql.Int, requestId).query<{ id_company: number }>('SELECT id_company FROM requests_general WHERE id = @r;')).recordset[0]
  );
  if (!row?.id_company) return null;
  const company = await prisma.company.findUnique({ where: { id_company: row.id_company }, include: { sap_endpoints: true } });
  const ep = company?.sap_endpoints.find((e) => e.is_active);
  if (!company || !ep?.base_url || !ep.client) return null;
  return {
    idCompany: company.id_company,
    companyName: company.company.trim(),
    endpoint: { baseUrl: ep.base_url, username: ep.username ?? '', password: ep.password ?? '', companyDB: ep.client },
  };
}

/** Answers of the request, in the shape that the form rules use. Hidden fields are not saved, so all of them count. */
async function answersOf(requestId: number): Promise<{ fields: FormField[]; values: FieldValues }> {
  type Saved = { id: number; field_label: string; field_type: string; config_json: string | null; value_text: string | null };
  const saved = await withMssqlPool(async (pool) =>
    (await pool.request().input('r', sql.Int, requestId).query<Saved>(`
      SELECT f.id, f.field_label, f.field_type, f.config_json, v.value_text
      FROM request_form_value v
      INNER JOIN process_form_field f ON f.id = v.id_form_field
      WHERE v.id_request_general = @r AND v.value_text IS NOT NULL;`)).recordset
  );
  const values: FieldValues = {};
  for (const s of saved) values[s.id] = s.field_type === TABLE_FIELD_TYPE ? parseTableValue(s.value_text).rows : (s.value_text ?? '');
  return { fields: saved.map(({ id, field_label, field_type, config_json }) => ({ id, field_label, field_type, config_json, required: false, options: [], conditions: [] })), values };
}

/** Table of the request with a reader of its cells. Null when the request has none. */
function tableOf({ fields, values }: Awaited<ReturnType<typeof answersOf>>) {
  const table = legalizationFields(fields)?.table;
  if (!table) return null;
  const columns = parseTableConfig(table.config_json).columns;
  const rows = values[table.id];
  return { columns, rows: Array.isArray(rows) ? rows : [], cell: columnReader(columns) };
}

async function missingSuppliers(sap: SapSession, requestId: number): Promise<PendingSupplier[]> {
  const table = tableOf(await answersOf(requestId));
  const missing: PendingSupplier[] = [];
  const all = suppliersOf((table?.rows ?? []).map((row) => ({ nit: nitDigits(table?.cell(row, 'nit')), name: String(table?.cell(row, 'nombre del tercero') ?? '') })));
  for (const supplier of all) if (!(await readSupplier(sap, supplier.nit)).registered) missing.push(supplier);
  return missing;
}

/** Opens the branch of the flow with the task that creates suppliers. False when the process does not have it. */
async function markPendingSuppliers(requestId: number): Promise<boolean> {
  return withMssqlPool(async (pool) => {
    const r = await pool.request()
      .input('r', sql.Int, requestId)
      .input('f', sql.NVarChar(200), PENDING_SUPPLIERS_FIELD)
      .input('o', sql.NVarChar(200), PENDING_SUPPLIERS_OPTION)
      .query<{ marked: number }>(`
        INSERT INTO request_form_value (id_request_general, id_form_field, id_option, value_text, locked)
        SELECT @r, f.id, o.id, NULL, 1
        FROM process_category_request_general pcr
        INNER JOIN process_form_field f ON f.id_process_category = pcr.id_process_category AND f.field_label = @f
        INNER JOIN process_form_field_option o ON o.id_form_field = f.id AND o.option_label = @o AND o.active = 1
        WHERE pcr.id_request_general = @r
          AND NOT EXISTS (SELECT 1 FROM request_form_value v WHERE v.id_request_general = @r AND v.id_option = o.id);
        SELECT COUNT(*) AS marked FROM request_form_value v
        INNER JOIN process_form_field f ON f.id = v.id_form_field AND f.field_label = @f
        WHERE v.id_request_general = @r AND v.id_option IS NOT NULL;`);
    return Number(r.recordset[0]?.marked ?? 0) > 0;
  });
}

/**
 * SAP step before the draft: when a supplier is not in SAP, the flow gives a task to who creates suppliers in that
 * company. If SAP does not answer, the flow goes on and the draft step says what is missing.
 */
export async function checkLegalizationSuppliers(requestId: number, triggeredBy: TriggeredBy): Promise<string> {
  const company = await companyOf(requestId).catch(() => null);
  const step = await startStep({
    idRequest: requestId,
    stepKind: 'sap',
    stepName: 'Revisar proveedores de la legalización',
    actionKey: CHECK_SUPPLIERS_ACTION,
    triggerEvent: 'on_execute',
    triggeredBy,
    idCompany: company?.idCompany,
    sapEntity: 'BusinessPartners',
  });
  let sap: SapSession | null = null;
  try {
    if (!company) throw new Error('La empresa no tiene conexión activa con SAP.');
    sap = await loginLegalizationCompany(company);
    const missing = await missingSuppliers(sap, requestId);
    if (missing.length && !(await markPendingSuppliers(requestId))) throw new Error(`El proceso no tiene el campo ${PENDING_SUPPLIERS_FIELD}.`);
    await finishStep(step, { status: 'ok', responseSummary: savedSuppliers(missing) });
    return missing.length ? `Proveedores por crear en SAP: ${suppliersText(missing)}` : 'Todos los proveedores están en SAP';
  } catch (error) {
    console.error(`Legalizations: could not check the suppliers of request ${requestId}:`, error);
    await finishStep(step, { status: 'error', error: error instanceof Error ? error.message : String(error) });
    return 'No se pudieron revisar los proveedores en SAP';
  } finally {
    if (sap) await sapLogout(sap).catch(() => undefined);
  }
}

/** Why the task that creates suppliers cannot be resolved yet. Null for any other task, and when SAP does not answer. */
export async function pendingSuppliersBlock(taskRequestId: number): Promise<string | null> {
  const task = await withMssqlPool(async (pool) =>
    (await pool.request()
      .input('t', sql.Int, taskRequestId)
      .input('f', sql.NVarChar(200), PENDING_SUPPLIERS_FIELD)
      .query<{ id_request_general: number }>(`
        SELECT TOP 1 t.id_request_general
        FROM task_request_general t
        INNER JOIN task_condition_option c ON c.id_task = t.id_task
        INNER JOIN process_form_field_option o ON o.id = c.id_option
        INNER JOIN process_form_field f ON f.id = o.id_form_field AND f.field_label = @f
        WHERE t.id = @t;`)).recordset[0]
  );
  if (!task) return null;
  let sap: SapSession | null = null;
  try {
    const company = await companyOf(task.id_request_general);
    if (!company) return null;
    sap = await loginLegalizationCompany(company);
    const missing = await missingSuppliers(sap, task.id_request_general);
    return missing.length ? stillMissingText(missing) : null;
  } catch (error) {
    console.warn(`Legalizations: could not check the suppliers of request ${task.id_request_general}.`, error);
    return null;
  } finally {
    if (sap) await sapLogout(sap).catch(() => undefined);
  }
}

async function readCreditor(sap: SapSession, code: string) {
  if (!code) return null;
  const data = await sapGet<{ value?: { CardCode: string; CardName: string }[] }>(sap, `BusinessPartners?$select=CardCode,CardName&$filter=CardCode eq '${encodeURIComponent(code.replace(/'/g, "''"))}'`);
  const partner = data.value?.[0];
  return partner ? { code: partner.CardCode, name: partner.CardName } : null;
}

type Result = { created: boolean; detail: string };

async function attempt(requestId: number, sap: SapSession, company: LegalizationCompany): Promise<{ code: string; total: number; isNew: boolean } | { problems: string[] }> {
  // One draft for each request: a second run finds the first one.
  const current = await findDraft(sap, requestId, await savedCode(requestId));
  if (current) return { code: current.code, total: current.total, isNew: false };

  const answers = await answersOf(requestId);
  const table = tableOf(answers);
  if (!table) return { problems: ['La solicitud no tiene la Tabla Legalizaciones.'] };
  const { columns, rows, cell } = table;
  const refs = rows
    .map((row) => ({ supplierNit: nitDigits(cell(row, 'nit')), documentNumber: String(cell(row, 'numero de factura', 'factura') ?? '') }))
    .filter((r) => r.supplierNit);

  const catalog = await readCatalog(sap, company.companyName);
  const creditor = await readCreditor(sap, creditorCode(answers.fields, answers.values));
  const { recorded, suppliers } = await lookUpInvoices(sap, refs);
  const use = await readAccountingUse(sap, creditor?.code ?? '');
  const { problems, draft } = buildDraft({
    requestId,
    columns,
    rows,
    facts: { catalog, creditor, suppliers, recorded, ...use },
    sapUser: company.endpoint.username,
    today: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }),
  });
  if (!draft) return { problems };
  return { code: await writeDraft(sap, requestId, draft), total: draft.total, isNew: true };
}

async function run(requestId: number, triggeredBy: TriggeredBy): Promise<Result> {
  const company = await companyOf(requestId).catch(() => null);
  const step = await startStep({
    idRequest: requestId,
    stepKind: 'sap',
    stepName: 'Crear borrador de legalización',
    actionKey: CREATE_DRAFT_ACTION,
    triggerEvent: 'on_execute',
    triggeredBy,
    idCompany: company?.idCompany,
    sapEntity: 'U_HBT_LEGENC',
  });
  const fail = async (problems: string[]): Promise<Result> => {
    await finishStep(step, { status: 'error', error: problems.join('\n') });
    return { created: false, detail: `No se creó el borrador de legalización. ${problems.join(' ')}` };
  };
  if (!company) return fail(['La empresa no tiene conexión activa con SAP.']);
  let sap: SapSession | null = null;
  try {
    sap = await loginLegalizationCompany(company);
    const result = await attempt(requestId, sap, company);
    if ('problems' in result) return await fail(result.problems);
    const number = Number(result.code);
    await finishStep(step, { status: 'ok', sapDocNum: number, responseSummary: { code: result.code, total: result.total, isNew: result.isNew } });
    return { created: true, detail: `Borrador de legalización ${number}${result.isNew ? '' : ' (ya existía)'}` };
  } catch (error) {
    console.error(`Legalizations: could not create the draft of request ${requestId}:`, error);
    return fail([`SAP no permitió crear el borrador: ${error instanceof Error ? error.message : String(error)}`]);
  } finally {
    if (sap) await sapLogout(sap).catch(() => undefined);
  }
}

const running = new Map<number, Promise<Result>>();

/**
 * Creates the draft once. It never throws and never stops the payment: when something is missing, the reason stays
 * in the request and accounting can try again.
 */
export function createLegalizationDraft(requestId: number, triggeredBy: TriggeredBy): Promise<Result> {
  // Two clicks at the same time share one attempt.
  const current = running.get(requestId) ?? run(requestId, triggeredBy).finally(() => running.delete(requestId));
  running.set(requestId, current);
  return current;
}

async function lastRun(requestId: number) {
  type Run = { status: string; error: string | null };
  return withMssqlPool(async (pool) =>
    (await pool.request().input('r', sql.Int, requestId).input('a', sql.NVarChar(50), CREATE_DRAFT_ACTION).query<Run>(`
      SELECT TOP 1 status, error FROM dbo.workflow_execution_log
      WHERE id_request_general = @r AND action_key = @a AND step_kind = N'sap' ORDER BY id DESC;`)).recordset[0]
  );
}

async function savedCode(requestId: number): Promise<string | null> {
  const row = await withMssqlPool(async (pool) =>
    (await pool.request().input('r', sql.Int, requestId).input('a', sql.NVarChar(50), CREATE_DRAFT_ACTION).query<{ n: number }>(`
      SELECT TOP 1 sap_doc_num AS n FROM dbo.workflow_execution_log
      WHERE id_request_general = @r AND action_key = @a AND status = N'ok' AND sap_doc_num IS NOT NULL ORDER BY id DESC;`)).recordset[0]
  );
  return row ? String(row.n).padStart(10, '0') : null;
}

export interface DraftAccess {
  /** The request has the SAP step, so it was already authorized. */
  applies: boolean;
  canRead: boolean;
  canCreate: boolean;
  /** The SAP step has not finished: the workflow engine must run it. */
  stepOpen: boolean;
  /** The flow has not reached the draft: the suppliers are being created. */
  waitingSuppliers: boolean;
}

/** Whoever has a task in the request, owns the process or administers may create it. Who only asks may see it. */
export async function draftAccess(requestId: number, user: { id: string; role?: string | null }): Promise<DraftAccess> {
  type Access = { status_req: number; is_requester: number; involved: number; step_status: number | null; checked: number };
  const row = await withMssqlPool(async (pool) =>
    (await pool.request().input('r', sql.Int, requestId).input('u', sql.NVarChar(50), user.id).input('a', sql.NVarChar(50), CREATE_DRAFT_ACTION).input('c', sql.NVarChar(50), CHECK_SUPPLIERS_ACTION).query<Access>(`
      SELECT rg.status_req,
        CASE WHEN rg.id_requester = @u THEN 1 ELSE 0 END AS is_requester,
        CASE WHEN EXISTS (
          SELECT 1 FROM task_request_general t WHERE t.id_request_general = rg.id AND (t.id_assigned = @u OR t.id_executor_final = @u)
        ) OR EXISTS (
          SELECT 1 FROM process_category_request_general pcrg
          INNER JOIN user_process_category_request_general upc ON upc.id_process_category = pcrg.id_process_category
          WHERE pcrg.id_request_general = rg.id AND upc.id_user = @u
        ) THEN 1 ELSE 0 END AS involved,
        (SELECT TOP 1 t.id_status FROM task_request_general t
         INNER JOIN dbo.task_sap_action a ON a.id_task = t.id_task AND a.action_key = @a
         WHERE t.id_request_general = rg.id ORDER BY t.id DESC) AS step_status,
        CASE WHEN EXISTS (
          SELECT 1 FROM task_request_general t INNER JOIN dbo.task_sap_action a ON a.id_task = t.id_task AND a.action_key = @c
          WHERE t.id_request_general = rg.id
        ) THEN 1 ELSE 0 END AS checked
      FROM requests_general rg WHERE rg.id = @r;`)).recordset[0]
  );
  if (!row) return { applies: false, canRead: false, canCreate: false, stepOpen: false, waitingSuppliers: false };
  const manages = Number(row.involved) === 1 || user.role === 'admin' || user.role === 'super_user';
  return {
    applies: row.step_status !== null || Number(row.checked) === 1,
    canRead: manages || Number(row.is_requester) === 1,
    canCreate: manages && row.step_status !== null && Number(row.status_req) !== CANCELLED_REQUEST,
    stepOpen: Number(row.step_status) === OPEN_TASK,
    waitingSuppliers: row.step_status === null && Number(row.checked) === 1,
  };
}

export interface DraftView {
  draft: { number: number; state: string | null; journal: string; total: number; lines: number; complete: boolean } | null;
  problems: string[];
  /** To create in SAP before the draft. Only while the flow waits for them. */
  suppliers?: PendingSupplier[];
}

/** Suppliers that the flow is waiting for, as they were when the request was authorized. */
export async function readPendingSuppliers(requestId: number): Promise<PendingSupplier[]> {
  const row = await withMssqlPool(async (pool) =>
    (await pool.request().input('r', sql.Int, requestId).input('a', sql.NVarChar(50), CHECK_SUPPLIERS_ACTION).query<{ response_summary: string | null }>(`
      SELECT TOP 1 response_summary FROM dbo.workflow_execution_log
      WHERE id_request_general = @r AND action_key = @a AND status = N'ok' ORDER BY id DESC;`)).recordset[0]
  );
  return parseSavedSuppliers(row?.response_summary);
}

/** What the request shows: the draft as it is in SAP now, or why there is none. */
export async function readDraftView(requestId: number): Promise<DraftView> {
  const [last, code] = await Promise.all([lastRun(requestId), savedCode(requestId)]);
  const problems = last?.status === 'error' ? (last.error ?? '').split('\n').filter(Boolean) : [];
  if (!code) return { draft: null, problems };
  const company = await companyOf(requestId);
  let sap: SapSession | null = null;
  try {
    if (!company) throw new Error('no SAP endpoint');
    sap = await loginLegalizationCompany(company);
    const found = await findDraft(sap, requestId, code);
    if (!found) return { draft: null, problems: problems.length ? problems : [`El borrador ${Number(code)} ya no está en SAP.`] };
    return {
      draft: { number: Number(found.code), state: DRAFT_STATES[found.state] ?? null, journal: found.journal, total: found.total, lines: found.lines, complete: Math.abs(found.linesTotal - found.total) < 1 },
      problems: [],
    };
  } catch (error) {
    // SAP did not answer: the number is known anyway.
    console.warn(`Legalizations: could not read draft ${code} from SAP.`, error);
    return { draft: { number: Number(code), state: null, journal: '', total: 0, lines: 0, complete: true }, problems: [] };
  } finally {
    if (sap) await sapLogout(sap).catch(() => undefined);
  }
}
