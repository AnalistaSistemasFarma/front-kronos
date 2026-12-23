import sql from 'mssql';
import sqlConfig from '../../dbconfig.js';
import { delegatedAssigneeApply, effectiveAssigneeSql } from '../requests-general/reassignmentDelegation';
import { sapLogin, sapLogout, SapError, type SapSession } from '../sap/serviceLayer';
import { withStep } from '../workflow-sap/executionLog';
import { salesEndpointForUser } from './access';
import { checkAgentTurn, TURN_MAX_HOURS, type AgentTurnCheck, type AgentTurnInput } from './agentDraftOffer';
import { previewDraftSend, type DraftSendPreview } from './flow';
import { EVAL_FIELD_LABEL, OPTION_CREDIT, OPTION_PRICE } from './flowOptions';
import { offerFlowBlock, startOfferFlow } from './offerFlow';
import type { Destino } from './rules';

/**
 * Bulk «Enviar» of the person's sales offer DRAFTS, requested by a SynerLink assistant (ATC - OLP) through
 * kronos-mcp (kronos_submit_sales_offer_drafts). Nicolás Rivera, 2026-12-15 (SynerLink conv 1, msgs 54193
 * and 54195): option 2, "send them to the flow from the chat with explicit confirmation", and "what matters
 * is that the person can SIMULATE what is going to happen".
 *
 * Two modes, both with the same per-draft checks and the same evaluation the flow runs:
 *  - dryRun: writes NOTHING (neither SAP nor the database). For each draft it returns where it would go
 *    (direct order, price authorization, credit authorization), why (lines below the list price or
 *    without list price; committed credit vs limit), the exchange rate check, the delivery point, who
 *    would receive the authorization task, and the errors that would block it. The evaluation is
 *    previewDraftSend (flow.ts): the SAME loadEvaluationInput + evaluarEnvio that evaluateRules stores in
 *    sales_authorization.evaluacion when the flow really runs.
 *  - submit: the person's confirmation message (an ApprovalCard reply) must say exactly
 *    "ENVIAR AL FLUJO #<request> #<request> ..." with the SAME set of requests, be recent and hers. Each
 *    draft then goes through startOfferFlow, the same function as «Enviar» of «Mis ofertas en borrador»
 *    (request opened, sales_authorization, SAP tasks: rules, stages, TRM, ShipToCode and the per-company
 *    order queue of hotfix -311). Sequential; one failure does not stop the others.
 *
 * Who: the person is the author of the message (resolved by the MCP and checked again here): active, with
 * the assistant assigned in the company and «Ventas · Gestionar ofertas». Only HER drafts in status
 * 'borrador' are accepted. Each real attempt on one of her requests is written to workflow_execution_log
 * (action_key sales.agent_submit) with the confirming message.
 */

/** Drafts per call (same cap as a sales automation run). */
export const MAX_SUBMIT_PER_CALL = 30;
/** Drafts a person may send to the flow per day (manual sends count too). */
export const MAX_SUBMIT_PER_DAY = 200;
/** Minutes the confirmation message stays valid. */
export const CONFIRMATION_MAX_MINUTES = 30;
/** Seconds to wait, after sending, for the flow to store its own evaluation (to report the real stage). */
export const ACTUAL_OUTCOME_WAIT_MS = 20_000;

export const CONFIRMATION_PREFIX = 'ENVIAR AL FLUJO';

/** Exact reply text the assistant puts in the ApprovalCard button for these requests (sorted, unique). */
export function confirmationText(requestIds: number[]): string {
  const ids = [...new Set(requestIds.filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
  return `${CONFIRMATION_PREFIX} ${ids.map((n) => `#${n}`).join(' ')}`;
}

/**
 * Request ids of a confirmation message, or null when it is not a confirmation. Tolerates case, accents
 * are not expected, extra spaces, an optional colon and commas between ids. Nothing else is allowed in
 * the message, so a free sentence never counts as a confirmation.
 */
export function parseConfirmation(body: string): number[] | null {
  const text = String(body ?? '').replace(/\s+/g, ' ').trim();
  if (text.length > 2000 || text.slice(0, CONFIRMATION_PREFIX.length).toUpperCase() !== CONFIRMATION_PREFIX) return null;
  const tokens = text.slice(CONFIRMATION_PREFIX.length).replace(/^ ?:/, '').split(/[\s,]+/).filter(Boolean);
  if (!tokens.length || !tokens.every((t) => /^#\d{1,9}$/.test(t))) return null;
  return [...new Set(tokens.map((t) => Number(t.slice(1))))].sort((a, b) => a - b);
}

export function sameIdSet(a: number[], b: number[]): boolean {
  const x = [...new Set(a)].sort((p, q) => p - q);
  const y = [...new Set(b)].sort((p, q) => p - q);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

export class AgentSubmitRejection extends Error {
  status: number;
  constructor(message: string, status = 422) {
    super(message);
    this.name = 'AgentSubmitRejection';
    this.status = status;
  }
}

export interface AgentSubmitInput extends AgentTurnInput {
  requestIds: number[];
  draftIds: number[];
  dryRun: boolean;
}

export interface OwnDraftRow {
  id: number;
  doc_entry: number;
  quotation_doc_entry: number | null;
  id_request_general: number | null;
  id_user: string;
  status: string;
}

export interface TaskAssignee {
  task: string;
  people: { name: string | null; email: string | null }[];
  /** 'always' or, for a price authorization, 'if_credit_still_exceeds' (the credit is re-evaluated after prices). */
  when: 'always' | 'if_credit_still_exceeds';
}

export type SubmitOutcome = 'direct_order' | 'price_authorization' | 'credit_authorization' | 'blocked';

export interface DraftReport {
  requestId: number | null;
  draftId: number | null;
  docEntry: number | null;
  docNum: number | null;
  cardCode: string | null;
  cardName: string | null;
  reference: string | null;
  total: number | null;
  /** Predicted destination (dry run and, in submit, computed right before sending). */
  outcome: SubmitOutcome;
  outcomeLabel: string;
  reason: string;
  priceLines: { itemCode: string; unitPrice: number; listPrice: number | null }[];
  credit: { committed: number; limit: number; exceeds: boolean } | null;
  exchangeRate: { ok: boolean; message: string | null } | null;
  shipTo: { code: string | null; via: string } | null;
  nextAssignees: TaskAssignee[];
  errors: string[];
  /** Submit only. */
  result?: 'sent' | 'rejected';
  /** Submit only: destination the flow itself evaluated (sales_authorization.evaluacion), when ready. */
  actualOutcome?: SubmitOutcome | 'pending';
  matchesSimulation?: boolean | null;
}

export interface AgentSubmitResult {
  dryRun: boolean;
  person: { name: string | null; email: string };
  drafts: DraftReport[];
  summary: Record<string, number>;
  /** Dry run: reply text for the ApprovalCard button that sends the drafts that can go. */
  confirmation?: string | null;
}

export interface AgentSubmitDeps {
  db: {
    checkTurn(i: AgentTurnInput, windowMinutes: number): Promise<AgentTurnCheck>;
    loadDrafts(companyId: number, requestIds: number[], draftIds: number[]): Promise<OwnDraftRow[]>;
    sentToday(companyId: number, userId: string): Promise<number>;
    processOfRequest(idRequest: number): Promise<number | null>;
    authorizationAssignees(idProcess: number, optionLabel: string): Promise<{ task: string; people: { name: string | null; email: string | null }[] }[]>;
    actualEvaluations(requestIds: number[]): Promise<Map<number, Destino | null>>;
  };
  salesEndpointForUser: typeof salesEndpointForUser;
  sapLogin: typeof sapLogin;
  sapLogout: typeof sapLogout;
  previewDraftSend: typeof previewDraftSend;
  startOfferFlow: typeof startOfferFlow;
  /** Message of the temporary block of the company's offer flow, or null. */
  offerBlockMessage?: (companyId: number) => Promise<string | null>;
  withStep: typeof withStep;
  sleep: (ms: number) => Promise<void>;
  actualWaitMs: number;
}

const OUTCOME_OF: Record<Destino, SubmitOutcome> = { PEDIDO: 'direct_order', AP: 'price_authorization', AE: 'credit_authorization' }; // english-check-ignore: legacy Evaluacion/Destino contract of lib/sales/rules.ts
const OUTCOME_LABEL: Record<SubmitOutcome, string> = {
  direct_order: 'Pedido directo (sin autorizaciones)',
  price_authorization: 'Autorización de precios',
  credit_authorization: 'Autorización de extracupo',
  blocked: 'No se puede enviar',
};

const money = (n: number) => Math.round(n).toLocaleString('es-CO');

/** Spanish explanation of an evaluation, for the person. PURE. */
export function describePreview(p: Pick<DraftSendPreview, 'evaluation' | 'validatesPrice'>): string {
  const ev = p.evaluation;
  const creditTxt = `cupo comprometido ${money(ev.cupo.comprometido)} de ${money(ev.cupo.limite)} (límite con tolerancia)`;
  if (ev.destino === 'AP') {
    const noList = ev.lineasConPrecio.filter((l) => l.listPrice == null).length;
    const diff = ev.lineasConPrecio.length - noList;
    const parts = [diff ? `${diff} línea(s) con precio distinto al de lista` : '', noList ? `${noList} línea(s) sin precio de lista` : ''].filter(Boolean);
    return `${parts.join(' y ')}; ${creditTxt}${ev.requiereCupo ? '; además excede el cupo: tras aprobar precios irá a extracupo' : ''}`;
  }
  if (ev.destino === 'AE') return `Excede el cupo: ${creditTxt}`;
  return `Precios de lista${p.validatesPrice ? '' : ' (la empresa no valida precio)'} y dentro del cupo: ${creditTxt}`;
}

function blank(row: Partial<OwnDraftRow> & { requestId?: number | null }, errors: string[]): DraftReport {
  return {
    requestId: row.id_request_general ?? row.requestId ?? null,
    draftId: row.id ?? null,
    docEntry: row.doc_entry ?? null,
    docNum: null,
    cardCode: null,
    cardName: null,
    reference: null,
    total: null,
    outcome: 'blocked',
    outcomeLabel: OUTCOME_LABEL.blocked,
    reason: errors[0] ?? 'No se puede enviar.',
    priceLines: [],
    credit: null,
    exchangeRate: null,
    shipTo: null,
    nextAssignees: [],
    errors,
  };
}

const posIntList = (v: unknown): number[] =>
  Array.isArray(v) ? [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];

/** Parses and bounds the body. */
export function parseAgentSubmitBody(raw: unknown): { input: AgentSubmitInput } | { error: string } {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const n = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  const companyId = n(b.companyId);
  const conversationId = n(b.conversationId);
  const messageId = n(b.messageId);
  const userId = String(b.userId ?? '').trim();
  const agentCode = String(b.agentCode ?? '').trim().toLowerCase();
  if (!companyId || !conversationId || !messageId || !/^[A-Za-z0-9_-]{1,64}$/.test(userId) || !/^[a-z0-9_-]{1,60}$/.test(agentCode)) {
    return { error: 'Faltan o son inválidos companyId, conversationId, messageId, userId o agentCode.' };
  }
  const requestIds = posIntList(b.requestIds);
  const draftIds = posIntList(b.draftIds);
  if (!requestIds.length && !draftIds.length) return { error: 'Indique al menos una solicitud o un borrador.' };
  if (requestIds.length + draftIds.length > MAX_SUBMIT_PER_CALL) return { error: `Máximo ${MAX_SUBMIT_PER_CALL} borradores por llamada.` };
  return { input: { companyId, conversationId, messageId, userId, agentCode, requestIds, draftIds, dryRun: b.dryRun === true } };
}

const sqlDb: AgentSubmitDeps['db'] = {
  checkTurn: checkAgentTurn,
  async loadDrafts(companyId, requestIds, draftIds) {
    if (!requestIds.length && !draftIds.length) return [];
    const pool = await sql.connect(sqlConfig);
    const r = pool.request().input('c', sql.Int, companyId);
    const reqList = requestIds.map((id, i) => (r.input(`r${i}`, sql.Int, id), `@r${i}`));
    const draftList = draftIds.map((id, i) => (r.input(`d${i}`, sql.Int, id), `@d${i}`));
    const where = [reqList.length ? `id_request_general IN (${reqList.join(',')})` : '', draftList.length ? `id IN (${draftList.join(',')})` : ''].filter(Boolean).join(' OR ');
    const rs = await r.query<OwnDraftRow>(`
      SELECT id, doc_entry, quotation_doc_entry, id_request_general, id_user, status
      FROM dbo.sales_offer_draft WITH (NOLOCK)
      WHERE id_company = @c AND (${where});`);
    return rs.recordset;
  },
  async sentToday(companyId, userId) {
    const pool = await sql.connect(sqlConfig);
    // Bogotá day (UTC-5, no daylight saving).
    const r = await pool.request().input('c', sql.Int, companyId).input('u', sql.NVarChar(50), userId).query(`
      SELECT COUNT(1) AS n FROM dbo.sales_offer_draft WITH (NOLOCK)
      WHERE id_company = @c AND id_user = @u AND status = N'enviado'
        AND updated_at >= DATEADD(HOUR, 5, CAST(CAST(DATEADD(HOUR, -5, SYSUTCDATETIME()) AS date) AS datetime2));`);
    return Number(r.recordset[0]?.n ?? 0);
  },
  async processOfRequest(idRequest) {
    const pool = await sql.connect(sqlConfig);
    const r = await pool.request().input('r', sql.Int, idRequest).query(
      `SELECT TOP 1 id_process_category AS p FROM process_category_request_general WITH (NOLOCK) WHERE id_request_general = @r;`
    );
    return r.recordset[0]?.p ?? null;
  },
  async authorizationAssignees(idProcess, optionLabel) {
    // Same assignee resolution as createGeneralRequest / fireConditionalTasks: template assignee, active
    // reassignment (delegation) and, when the option has its own assignees, those replace the template.
    const pool = await sql.connect(sqlConfig);
    const r = await pool.request().input('p', sql.Int, idProcess).input('f', sql.NVarChar(200), EVAL_FIELD_LABEL).input('o', sql.NVarChar(200), optionLabel).query<{
      id_task: number;
      task: string;
      name: string | null;
      email: string | null;
      option_people: number;
    }>(`
      SELECT tpc.id AS id_task, tpc.task, tpc.display_order, u.name, u.email,
        (SELECT COUNT(1) FROM dbo.task_option_assignee toa WHERE toa.id_task = tpc.id AND toa.id_option = o.id) AS option_people
      FROM task_process_category tpc
      INNER JOIN task_condition_option tco ON tco.id_task = tpc.id
      INNER JOIN process_form_field_option o ON o.id = tco.id_option AND o.option_label = @o
      INNER JOIN process_form_field f ON f.id = o.id_form_field AND f.field_label = @f
      LEFT JOIN user_task_request_general utrg ON utrg.id_task = tpc.id
      ${delegatedAssigneeApply('tpc.id', 'utrg.id_user')}
      LEFT JOIN [user] u ON u.id = ${effectiveAssigneeSql('utrg.id_user')}
      WHERE tpc.id_process_category = @p AND tpc.active = 1 AND tpc.is_authorization = 1
      UNION ALL
      SELECT tpc.id, tpc.task, tpc.display_order, u.name, u.email, -1
      FROM task_process_category tpc
      INNER JOIN task_condition_option tco ON tco.id_task = tpc.id
      INNER JOIN process_form_field_option o ON o.id = tco.id_option AND o.option_label = @o
      INNER JOIN process_form_field f ON f.id = o.id_form_field AND f.field_label = @f
      INNER JOIN dbo.task_option_assignee toa ON toa.id_task = tpc.id AND toa.id_option = o.id
      INNER JOIN [user] u ON u.id = toa.id_user AND u.isActive = 1
      WHERE tpc.id_process_category = @p AND tpc.active = 1 AND tpc.is_authorization = 1
      ORDER BY 3, 1;`);
    const byTask = new Map<number, { task: string; people: { name: string | null; email: string | null }[]; fromOption: boolean }>();
    for (const x of r.recordset) {
      const t = byTask.get(x.id_task) ?? { task: x.task, people: [], fromOption: false };
      if (x.option_people === -1 && !t.fromOption) {
        t.fromOption = true;
        t.people = [];
      }
      const optionRow = x.option_people === -1;
      if ((t.fromOption ? optionRow : !optionRow) && x.email && !t.people.some((p) => p.email?.toLowerCase() === x.email?.toLowerCase())) {
        t.people.push({ name: x.name, email: x.email });
      }
      byTask.set(x.id_task, t);
    }
    return [...byTask.values()].map(({ task, people }) => ({ task, people }));
  },
  async actualEvaluations(requestIds) {
    const out = new Map<number, Destino | null>();
    if (!requestIds.length) return out;
    const pool = await sql.connect(sqlConfig);
    const r = pool.request();
    const list = requestIds.map((id, i) => (r.input(`r${i}`, sql.Int, id), `@r${i}`));
    const rs = await r.query<{ id_request_general: number; evaluacion: string | null }>(
      `SELECT id_request_general, evaluacion FROM dbo.sales_authorization WITH (NOLOCK) WHERE id_request_general IN (${list.join(',')});`
    );
    for (const x of rs.recordset) {
      let destino: Destino | null = null;
      try {
        const d = x.evaluacion ? (JSON.parse(x.evaluacion) as { destino?: string }).destino : null;
        destino = d === 'AP' || d === 'AE' || d === 'PEDIDO' ? d : null;
      } catch {
        destino = null;
      }
      out.set(Number(x.id_request_general), destino);
    }
    return out;
  },
};

export const defaultAgentSubmitDeps: AgentSubmitDeps = {
  db: sqlDb,
  salesEndpointForUser,
  sapLogin,
  sapLogout,
  previewDraftSend,
  startOfferFlow,
  offerBlockMessage: async (companyId) => (await offerFlowBlock(companyId))?.message ?? null,
  withStep,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  actualWaitMs: ACTUAL_OUTCOME_WAIT_MS,
};

const friendly = (e: unknown) => (e instanceof SapError ? e.friendly : e instanceof Error ? e.message : String(e));

/** Who receives the authorization task(s) for a destination. */
async function assigneesFor(deps: AgentSubmitDeps, idProcess: number | null, preview: DraftSendPreview, cache: Map<string, TaskAssignee[]>): Promise<TaskAssignee[]> {
  if (!idProcess) return [];
  const chain = async (label: string, when: TaskAssignee['when']) => {
    const key = `${idProcess}|${label}|${when}`;
    if (!cache.has(key)) cache.set(key, (await deps.db.authorizationAssignees(idProcess, label)).map((t) => ({ ...t, when })));
    return cache.get(key)!;
  };
  const ev = preview.evaluation;
  if (ev.destino === 'AP') return [...(await chain(OPTION_PRICE, 'always')), ...(ev.requiereCupo ? await chain(OPTION_CREDIT, 'if_credit_still_exceeds') : [])];
  if (ev.destino === 'AE') return chain(OPTION_CREDIT, 'always');
  return [];
}

/**
 * Simulates (dryRun) or sends the person's drafts. Throws AgentSubmitRejection for a call-level refusal
 * (person, permission, confirmation, caps); per-draft problems come back in each DraftReport.
 */
export async function submitAgentDrafts(input: AgentSubmitInput, deps: AgentSubmitDeps = defaultAgentSubmitDeps): Promise<AgentSubmitResult> {
  const total = input.requestIds.length + input.draftIds.length;
  if (!total) throw new AgentSubmitRejection('Indique al menos una solicitud o un borrador.', 400);
  if (total > MAX_SUBMIT_PER_CALL) throw new AgentSubmitRejection(`Máximo ${MAX_SUBMIT_PER_CALL} borradores por llamada.`, 400);

  const window = input.dryRun ? TURN_MAX_HOURS * 60 : CONFIRMATION_MAX_MINUTES;
  const turn = await deps.db.checkTurn(input, window);
  if (!turn.ok) {
    const late = !input.dryRun && /mensaje/.test(turn.reason) ? ` (la confirmación vale ${CONFIRMATION_MAX_MINUTES} minutos)` : '';
    throw new AgentSubmitRejection(`No autorizado: ${turn.reason}${late}.`, 403);
  }
  const access = await deps.salesEndpointForUser(turn.email, input.companyId, 'write');
  if (!access?.endpoint) throw new AgentSubmitRejection('La persona no tiene el permiso Ventas · Gestionar ofertas en esta empresa.', 403);

  const rows = await deps.db.loadDrafts(input.companyId, input.requestIds, input.draftIds);
  // Every id asked for, in order, mapped to its row (or to nothing).
  const wanted: { requestId: number | null; row: OwnDraftRow | null }[] = [
    ...input.requestIds.map((id) => ({ requestId: id, row: rows.find((r) => Number(r.id_request_general) === id) ?? null })),
    ...input.draftIds.map((id) => {
      const row = rows.find((r) => Number(r.id) === id) ?? null;
      return { requestId: row?.id_request_general ?? null, row };
    }),
  ].filter((w, i, all) => !w.row || all.findIndex((o) => o.row?.id === w.row!.id) === i);

  if (!input.dryRun) {
    const confirmed = parseConfirmation(turn.body);
    if (!confirmed) {
      throw new AgentSubmitRejection(`El mensaje indicado no es una confirmación. La persona debe responder exactamente: ${confirmationText(wanted.map((w) => w.requestId ?? 0))}`, 409);
    }
    const asked = wanted.map((w) => w.requestId).filter((x): x is number => x != null);
    if (asked.length !== wanted.length || !sameIdSet(confirmed, asked)) {
      throw new AgentSubmitRejection(`La confirmación de la persona (${confirmationText(confirmed)}) no corresponde a las mismas solicitudes de esta llamada. No se envió nada.`, 409);
    }
    const already = await deps.db.sentToday(input.companyId, input.userId);
    if (already + wanted.length > MAX_SUBMIT_PER_DAY) {
      throw new AgentSubmitRejection(`Tope diario: la persona ya envió ${already} oferta(s) hoy y el máximo es ${MAX_SUBMIT_PER_DAY}. No se envió nada.`, 429);
    }
  }

  const blockMessage = (await deps.offerBlockMessage?.(input.companyId)) ?? null;
  const reports: DraftReport[] = [];
  const assigneeCache = new Map<string, TaskAssignee[]>();
  const sap: SapSession = await deps.sapLogin(access.endpoint);
  try {
    for (const w of wanted) {
      const row = w.row;
      if (!row || row.id_user !== input.userId) {
        // Never says whose it is.
        reports.push(blank({ requestId: w.requestId }, ['No es un borrador suyo en esta empresa.']));
        continue;
      }
      if (row.status !== 'borrador') {
        reports.push(blank(row, [`Ya no está en borrador (estado ${row.status}).`]));
        continue;
      }
      if (!row.id_request_general) {
        reports.push(blank(row, ['El borrador no tiene solicitud: ábralo en «Mis ofertas en borrador» y vuelva a intentarlo.']));
        continue;
      }
      let preview: DraftSendPreview;
      let report: DraftReport;
      try {
        preview = await deps.previewDraftSend(sap, input.companyId, row.doc_entry);
        const d = preview.draft;
        const errors: string[] = [];
        if (d.DocumentStatus !== 'bost_Open' || preview.state !== 'B') {
          errors.push(`La oferta ya no está en borrador en SAP (estado ${preview.state ?? String(d.U_SEND_State ?? 'sin estado')}).`);
        }
        if (preview.trmBlock) errors.push(preview.trmBlock);
        if (blockMessage) errors.push(blockMessage);
        const outcome = errors.length ? 'blocked' : OUTCOME_OF[preview.evaluation.destino];
        report = {
          requestId: row.id_request_general,
          draftId: row.id,
          docEntry: row.doc_entry,
          docNum: d.DocNum == null ? null : Number(d.DocNum),
          cardCode: d.CardCode == null ? null : String(d.CardCode),
          cardName: d.CardName == null ? null : String(d.CardName),
          reference: d.NumAtCard == null || d.NumAtCard === '' ? null : String(d.NumAtCard),
          total: d.DocTotal == null ? null : Number(d.DocTotal),
          outcome,
          outcomeLabel: OUTCOME_LABEL[outcome],
          reason: errors.length ? errors.join(' ') : describePreview(preview),
          priceLines: preview.evaluation.lineasConPrecio,
          credit: { committed: preview.evaluation.cupo.comprometido, limit: preview.evaluation.cupo.limite, exceeds: preview.evaluation.cupo.excede },
          exchangeRate: { ok: !preview.trmBlock, message: preview.trmBlock },
          shipTo: preview.shipTo,
          nextAssignees: errors.length ? [] : await assigneesFor(deps, await deps.db.processOfRequest(row.id_request_general), preview, assigneeCache),
          errors,
        };
      } catch (e) {
        reports.push(blank(row, [friendly(e)]));
        continue;
      }
      if (!input.dryRun) {
        const idRequest = row.id_request_general;
        const audit = {
          idRequest,
          stepKind: 'system' as const,
          stepName: `Enviar al flujo desde el chat (${input.agentCode}, confirmado por ${turn.name ?? turn.email} en el mensaje ${input.messageId})`,
          actionKey: 'sales.agent_submit',
          triggerEvent: 'on_execute',
          triggeredBy: 'user' as const,
          idUser: input.userId,
          idCompany: input.companyId,
          sapEntity: 'Drafts',
          requestSummary: { agentCode: input.agentCode, conversationId: input.conversationId, messageId: input.messageId, confirmation: turn.body.slice(0, 400), predicted: report.outcome },
        };
        if (report.outcome === 'blocked') {
          report.result = 'rejected';
          await deps.withStep(audit, async () => null, () => ({ status: 'error', error: report.reason.slice(0, 500) })).catch(() => undefined);
        } else {
          try {
            const started = await deps.withStep(
              audit,
              () =>
                deps.startOfferFlow({
                  companyId: input.companyId,
                  userId: input.userId,
                  draft: preview.draft as never,
                  quotationDocEntry: row.quotation_doc_entry,
                  existingRequestId: idRequest,
                }),
              (r) => (r.ok ? { status: 'ok', sapDocEntry: row.doc_entry, responseSummary: { idRequest: r.idRequest } } : { status: 'error', error: r.error })
            );
            if (started.ok) {
              report.result = 'sent';
              report.requestId = started.idRequest;
            } else {
              report.result = 'rejected';
              report.errors.push(started.error);
              report.reason = started.error;
            }
          } catch (e) {
            report.result = 'rejected';
            report.errors.push(friendly(e));
            report.reason = friendly(e);
          }
        }
      }
      reports.push(report);
    }
  } finally {
    await deps.sapLogout(sap);
  }

  if (!input.dryRun) {
    // The SAP tasks of the flow run in the background; wait a little for the flow's own evaluation.
    const sent = reports.filter((r) => r.result === 'sent' && r.requestId != null);
    let actual = new Map<number, Destino | null>();
    const deadline = deps.actualWaitMs;
    for (let waited = 0; sent.length; waited += 1000) {
      actual = await deps.db.actualEvaluations(sent.map((r) => r.requestId!));
      if (sent.every((r) => actual.get(r.requestId!) != null) || waited >= deadline) break;
      await deps.sleep(1000);
    }
    for (const r of sent) {
      const d = actual.get(r.requestId!) ?? null;
      r.actualOutcome = d ? OUTCOME_OF[d] : 'pending';
      r.matchesSimulation = d ? OUTCOME_OF[d] === r.outcome : null;
    }
  }
  for (const r of reports) if (!input.dryRun && !r.result) r.result = 'rejected';

  const summary: Record<string, number> = { total: reports.length };
  for (const r of reports) summary[r.outcome] = (summary[r.outcome] ?? 0) + 1;
  if (!input.dryRun) {
    summary.sent = reports.filter((r) => r.result === 'sent').length;
    summary.rejected = reports.filter((r) => r.result === 'rejected').length;
  }
  const sendable = reports.filter((r) => r.outcome !== 'blocked' && r.requestId != null).map((r) => r.requestId!);
  return {
    dryRun: input.dryRun,
    person: { name: turn.name, email: turn.email },
    drafts: reports,
    summary,
    ...(input.dryRun ? { confirmation: sendable.length ? confirmationText(sendable) : null } : {}),
  };
}
