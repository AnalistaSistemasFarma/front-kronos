import sql from 'mssql';
import sqlConfig from '../../dbconfig.js';
import { todayBogota } from '../purchases/drafts';
import { sapGet, sapLogin, sapLogout, sapPost, SapError, type SapSession } from '../sap/serviceLayer';
import { salesEndpointForUser } from './access';
import { salesCompanyConfig, type SalesCompanyConfig } from './companyConfig';
import { MAX_IMPORT_LINES, type ImportLine } from './linesImport';
import { validateLines } from './linesValidate';
import { applyOfferOptions, buildOfferDraftPayload, buildQuotationPayload, sanitizeOfferLine, validateOffer, type OfferHeader, type OfferLine } from './offer';
import { createDraftOfferRequest } from './offerFlow';
import { searchPath, searchRows } from './search';
import { enforceServiceCoding } from './serviceCodingServer';
import { brandName } from '../brand/config';

/**
 * Sales offer DRAFT created by a SynerLink assistant on behalf of a person (Nicolás Rivera, 2026-12-14,
 * msgs 53082–53089: "ATC should be able to load offers from SynerLink, in bulk, but as DRAFTS").
 *
 * It is the SAME path as «Guardar en borrador» of the sales form (POST /api/sales/offers with modo
 * 'borrador'): Quotation (ER) + order Draft (B) in SAP, the open request of the company's «Oferta de
 * venta» process and the sales_offer_draft row, all owned by the PERSON. The flow never starts here:
 * the person reviews the draft in «Mis ofertas en borrador» and sends it herself, and only then the
 * business rules run (price rule, credit, authorizations, TRM, ShipToCode on the order).
 *
 * The lines go through the same server-side validation as the Excel import of the form
 * (validateLines: item exists, is active and sellable, warehouse exists or item default, list price
 * ALWAYS from SAP) and the same header/line checks as the form submit (validateOffer + delivery point
 * required when the customer has ship-to addresses). Nothing is written in SAP if any check fails.
 *
 * Who: the person is the author of the chat message the assistant is answering. The MCP resolves it
 * from the message (never from text the model types) and this module checks it AGAIN against the
 * database: the message is recent, written by that person and addressed to that assistant; the person
 * is active, has the assistant assigned in the company and has «Ventas · Gestionar ofertas» there.
 */

export const MAX_AGENT_OFFER_LINES = MAX_IMPORT_LINES;
/** Hours a chat message is accepted as proof of who is asking (same default as the MCP turn rule). */
export const TURN_MAX_HOURS = 6;
/** requests_general.status_req of a cancelled request: it does not block a new offer with the same reference. */
const CANCELLED_REQUEST_STATUS = 3;

export class AgentOfferRejection extends Error {
  status: number;
  errors?: { field: string; error: string }[];
  constructor(message: string, status = 422, errors?: { field: string; error: string }[]) {
    super(message);
    this.name = 'AgentOfferRejection';
    this.status = status;
    this.errors = errors;
  }
}

export interface AgentOfferInput {
  agentCode: string;
  companyId: number;
  conversationId: number;
  messageId: number;
  /** user.id of the person, as resolved by the MCP from the message. Checked again here. */
  userId: string;
  header: OfferHeader;
  lines: { ItemCode: string; Quantity: number; UnitPrice?: number | null; WarehouseCode?: string | null; ItemDescription?: string | null }[];
  /** Runs every check (person, permission, duplicates, SAP customer and lines) and writes nothing. */
  validateOnly?: boolean;
}

export interface AgentOfferPreview {
  validateOnly: true;
  cardCode: string;
  cardName: string | null;
  subjectReference: string | null;
  shipToCode: string | null;
  lines: OfferLine[];
  total: number;
  person: { name: string | null; email: string };
}

export interface AgentOfferResult {
  idRequest: number;
  docEntry: number;
  quotationDocEntry: number;
  subjectReference: string | null;
  lines: number;
  total: number;
  shipToCode: string | null;
  person: { name: string | null; email: string };
}

export interface CustomerAddress {
  AddressName: string;
  isDefault: boolean;
  BilltoDefault: string;
}

/**
 * Delivery point like the form: the requested one if it exists; otherwise the customer's default (or
 * the only one). With addresses and none resolved, the form does not let the offer go, nor does this.
 */
export function resolveShipTo(addresses: CustomerAddress[], requested?: string | null): { shipTo: string | null; payTo: string | null; error?: string } {
  const payTo = addresses[0]?.BilltoDefault ? String(addresses[0].BilltoDefault) : null;
  const wanted = String(requested ?? '').trim();
  if (wanted) {
    if (addresses.some((a) => a.AddressName === wanted)) return { shipTo: wanted, payTo };
    return { shipTo: null, payTo, error: `El punto de entrega ${wanted} no existe en la ficha del cliente.` };
  }
  const def = addresses.find((a) => a.isDefault) ?? (addresses.length === 1 ? addresses[0] : undefined);
  if (def) return { shipTo: def.AddressName, payTo };
  if (addresses.length > 0) return { shipTo: null, payTo, error: 'El cliente tiene varios puntos de entrega y ninguno por defecto: indique el punto de entrega.' };
  return { shipTo: null, payTo };
}

/** Sum of quantity x price, net of the line discount. */
export function lineTotal(lines: OfferLine[]): number {
  return lines.reduce((a, l) => a + l.Quantity * l.UnitPrice * (1 - Math.min(100, Math.max(0, Number(l.DiscountPercent ?? 0))) / 100), 0);
}

/** Escapes LIKE wildcards so a customer reference is matched literally. */
export function likeLiteral(v: string): string {
  return v.replace(/[\\%_[]/g, (c) => `[${c}]`);
}

/**
 * Subject tail written by offerSubject() for a customer reference: «... - <CardCode> - OC <ref>».
 * Used to find another live offer of the same customer with the same reference (duplicate guard).
 */
export function duplicateSubjectPattern(cardCode: string, reference: string): string {
  const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
  return `OV - % - ${likeLiteral(clean(cardCode))} - OC ${likeLiteral(clean(reference))}`;
}

/** Input lines in the shape the Excel import validator expects (row = position, 1-based). */
export function toImportLines(lines: AgentOfferInput['lines']): ImportLine[] {
  return lines.map((l, i) => ({
    row: i + 1,
    ItemCode: String(l.ItemCode ?? '').trim().slice(0, 50),
    Quantity: Number(l.Quantity),
    UnitPrice: l.UnitPrice == null ? null : Number(l.UnitPrice),
    WarehouseCode: String(l.WarehouseCode ?? '').trim().slice(0, 8),
    ItemDescription: String(l.ItemDescription ?? '').trim().slice(0, 200),
  }));
}

export interface AgentOfferDeps {
  db: {
    /** Person, assistant and turn checks. Returns the reason for a rejection or the person. */
    checkPerson(i: AgentOfferInput): Promise<{ ok: true; email: string; name: string | null } | { ok: false; reason: string }>;
    findDuplicate(companyId: number, cardCode: string, reference: string): Promise<number | null>;
    saveDraft(r: { companyId: number; docEntry: number; quotationDocEntry: number; userId: string; idRequest: number }): Promise<void>;
  };
  salesEndpointForUser: typeof salesEndpointForUser;
  salesCompanyConfig: (id: number) => Promise<SalesCompanyConfig | null>;
  sapLogin: typeof sapLogin;
  sapLogout: typeof sapLogout;
  sapGet: typeof sapGet;
  sapPost: typeof sapPost;
  validateLines: typeof validateLines;
  createDraftOfferRequest: typeof createDraftOfferRequest;
  today: () => string;
  now: () => Date;
  /** Service codes and automatic discounts (companies with service_coding_enabled only). */
  enforceServiceCoding?: typeof enforceServiceCoding;
}

/** Who is asking, proven by a chat message (shared with the bulk submit, agentSubmitDrafts.ts). */
export interface AgentTurnInput {
  agentCode: string;
  companyId: number;
  conversationId: number;
  messageId: number;
  userId: string;
}

export type AgentTurnCheck =
  | { ok: true; email: string; name: string | null; body: string }
  | { ok: false; reason: string };

/**
 * The message must be recent (windowMinutes), written by the person and addressed to the assistant; the
 * person must be active and have the assistant assigned in the company. Returns the message text too.
 */
export async function checkAgentTurn(i: AgentTurnInput, windowMinutes: number): Promise<AgentTurnCheck> {
  const pool = await sql.connect(sqlConfig);
  const r = await pool
    .request()
    .input('u', sql.NVarChar(50), i.userId)
    .input('code', sql.NVarChar(60), i.agentCode.trim().toLowerCase())
    .input('c', sql.Int, i.companyId)
    .input('conv', sql.Int, i.conversationId)
    .input('msg', sql.Int, i.messageId)
    .input('m', sql.Int, -Math.max(1, Math.floor(windowMinutes)))
    .query(`
      SELECT TOP 1 u.email, u.name, u.isActive, u.role AS user_role, a.id_agent, a.id_subprocess,
        (SELECT COUNT(1) FROM agent_company ac WHERE ac.id_agent = a.id_agent AND ac.id_company = @c) AS agent_in_company,
        (SELECT COUNT(1) FROM subprocess_user_company suc
           INNER JOIN company_user cu ON cu.id_company_user = suc.id_company_user
          WHERE cu.id_user = u.id AND cu.id_company = @c AND suc.id_subprocess = a.id_subprocess) AS has_agent,
        (SELECT TOP 1 m.body FROM chat_message m
           INNER JOIN chat_conversation cc ON cc.id = m.id_conversation
          WHERE m.id = @msg AND m.id_conversation = @conv AND m.role = N'user' AND m.id_user_author = u.id
            AND m.created_at > DATEADD(MINUTE, @m, SYSUTCDATETIME())
            AND ((cc.kind = N'direct' AND cc.id_agent = a.id_agent AND cc.id_user = u.id)
              OR (cc.kind = N'group' AND EXISTS (SELECT 1 FROM chat_message_delivery d WHERE d.id_message = m.id AND d.id_agent = a.id_agent)))) AS turn_body,
        (SELECT COUNT(1) FROM chat_message m
           INNER JOIN chat_conversation cc ON cc.id = m.id_conversation
          WHERE m.id = @msg AND m.id_conversation = @conv AND m.role = N'user' AND m.id_user_author = u.id
            AND m.created_at > DATEADD(MINUTE, @m, SYSUTCDATETIME())
            AND ((cc.kind = N'direct' AND cc.id_agent = a.id_agent AND cc.id_user = u.id)
              OR (cc.kind = N'group' AND EXISTS (SELECT 1 FROM chat_message_delivery d WHERE d.id_message = m.id AND d.id_agent = a.id_agent)))) AS turn_ok
      FROM [user] u
      CROSS JOIN agent a
      WHERE u.id = @u AND LOWER(a.code) = @code AND a.is_active = 1;`);
  const row = r.recordset[0];
  if (!row) return { ok: false, reason: 'persona o asistente inexistente' };
  if (!(row.isActive === true || row.isActive === 1) || row.user_role === 'supplier') return { ok: false, reason: 'la persona está inactiva' };
  if (!(Number(row.agent_in_company) > 0)) return { ok: false, reason: 'el asistente no trabaja en esa empresa' };
  if (row.id_subprocess == null || !(Number(row.has_agent) > 0)) return { ok: false, reason: 'la persona no tiene asignado este asistente en esa empresa' };
  if (!(Number(row.turn_ok) > 0)) return { ok: false, reason: 'el mensaje no prueba que la persona le esté escribiendo a este asistente' };
  return { ok: true, email: String(row.email ?? ''), name: row.name ?? null, body: String(row.turn_body ?? '') };
}

const sqlDb: AgentOfferDeps['db'] = {
  async checkPerson(i) {
    const r = await checkAgentTurn(i, TURN_MAX_HOURS * 60);
    return r.ok ? { ok: true, email: r.email, name: r.name } : r;
  },
  async findDuplicate(companyId, cardCode, reference) {
    const pool = await sql.connect(sqlConfig);
    const r = await pool
      .request()
      .input('c', sql.Int, companyId)
      .input('p', sql.NVarChar(300), duplicateSubjectPattern(cardCode, reference))
      .query(`SELECT TOP 1 id FROM requests_general WITH (NOLOCK)
              WHERE id_company = @c AND subject_request LIKE @p AND ISNULL(status_req, 0) <> ${CANCELLED_REQUEST_STATUS}
              ORDER BY id DESC;`);
    return r.recordset[0]?.id ?? null;
  },
  async saveDraft(d) {
    const pool = await sql.connect(sqlConfig);
    await pool
      .request()
      .input('c', sql.Int, d.companyId)
      .input('d', sql.Int, d.docEntry)
      .input('q', sql.Int, d.quotationDocEntry)
      .input('u', sql.NVarChar(50), d.userId)
      .input('r', sql.Int, d.idRequest)
      .query(`INSERT INTO dbo.sales_offer_draft (id_company, doc_entry, quotation_doc_entry, id_user, status, id_request_general) VALUES (@c, @d, @q, @u, N'borrador', @r);`);
  },
};

export const defaultAgentOfferDeps: AgentOfferDeps = {
  db: sqlDb,
  salesEndpointForUser,
  salesCompanyConfig,
  sapLogin,
  sapLogout,
  sapGet,
  sapPost,
  validateLines,
  createDraftOfferRequest,
  today: () => todayBogota(),
  now: () => new Date(),
};

/** Creates the offer as a DRAFT of the person. Throws AgentOfferRejection (nothing written) or SapError. */
export async function createAgentDraftOffer(input: AgentOfferInput, deps: AgentOfferDeps = defaultAgentOfferDeps): Promise<AgentOfferResult | AgentOfferPreview> {
  if (!input.lines.length) throw new AgentOfferRejection('La oferta no tiene líneas.');
  if (input.lines.length > MAX_AGENT_OFFER_LINES) throw new AgentOfferRejection(`Máximo ${MAX_AGENT_OFFER_LINES} líneas por oferta.`);

  const person = await deps.db.checkPerson(input);
  if (!person.ok) throw new AgentOfferRejection(`No autorizado: ${person.reason}.`, 403);

  const access = await deps.salesEndpointForUser(person.email, input.companyId, 'write');
  if (!access?.endpoint) throw new AgentOfferRejection('La persona no tiene el permiso Ventas · Gestionar ofertas en esta empresa.', 403);
  const conf = await deps.salesCompanyConfig(input.companyId);
  if (!conf?.activo || !conf.processOferta) throw new AgentOfferRejection('La empresa no tiene configurado el flujo de oferta de venta.');
  const opts = { descripcionEditable: conf.descripcionEditable, exigeOc: conf.exigeOc, allowLineDiscount: conf.allowLineDiscount }; // english-check-ignore: legacy SalesCompanyConfig/OfferOptions field

  const cardCode = String(input.header.CardCode ?? '').trim().slice(0, 50);
  const reference = String(input.header.NumAtCard ?? '').trim().slice(0, 100);
  if (!cardCode) throw new AgentOfferRejection('Elija el cliente.', 422, [{ field: 'CardCode', error: 'Elija el cliente.' }]);
  if (reference) {
    const dup = await deps.db.findDuplicate(input.companyId, cardCode, reference);
    if (dup) throw new AgentOfferRejection(`Ya existe la solicitud #${dup} para el cliente ${cardCode} con la referencia ${reference}. No se creó otra.`, 409);
  }

  const today = deps.today();
  const sap: SapSession = await deps.sapLogin(access.endpoint);
  try {
    // Customer: exists, is a customer, active; delivery point like the form.
    let bp: Record<string, unknown>;
    try {
      bp = await deps.sapGet<Record<string, unknown>>(sap, `${searchPath('customer_detail', { cardCode })},CardType,Valid,Frozen`);
    } catch (e) {
      if (e instanceof SapError && e.status === 404) throw new AgentOfferRejection(`El cliente ${cardCode} no existe en SAP.`);
      throw e;
    }
    if (String(bp.CardType ?? '') !== 'cCustomer') throw new AgentOfferRejection(`${cardCode} no es un cliente en SAP.`);
    if (bp.Frozen === 'tYES' || bp.Valid === 'tNO') throw new AgentOfferRejection(`El cliente ${cardCode} está inactivo en SAP.`);
    const ship = resolveShipTo(searchRows('customer_detail', bp) as unknown as CustomerAddress[], input.header.ShipToCode);
    if (ship.error) throw new AgentOfferRejection(ship.error, 422, [{ field: 'ShipToCode', error: ship.error }]);

    // Lines: same server validation as the Excel import of the form (list price always from SAP).
    const checked = await deps.validateLines(sap, {
      cardCode,
      input: toImportLines(input.lines),
      matchByDescription: false,
      descripcionEditable: conf.descripcionEditable, // english-check-ignore: legacy SalesCompanyConfig/OfferOptions field
      priceListDefault: conf.priceListDefault ?? null,
      defaultWarehouse: conf.defaultWarehouse ?? null,
    });
    if (checked.errors.length || checked.pending.length) {
      const errors = [...checked.errors.map((e) => ({ field: `DocumentLines[${e.row - 1}]`, error: e.error })), ...checked.pending.map((p) => ({ field: `DocumentLines[${p.row - 1}]`, error: 'Artículo no identificado.' }))];
      throw new AgentOfferRejection('Hay líneas que no pasan la validación de SAP. No se creó la oferta.', 422, errors);
    }
    const sanitized = checked.lines.sort((a, b) => Number(a.row) - Number(b.row)).map((l) => sanitizeOfferLine(l));
    let lines: OfferLine[] = applyOfferOptions(sanitized, opts);
    const header: OfferHeader = {
      CardCode: cardCode,
      DocDueDate: String(input.header.DocDueDate ?? ''),
      NumAtCard: reference || undefined,
      Comments: input.header.Comments,
      U_SEND_InterComments: input.header.U_SEND_InterComments,
      PickRemark: input.header.PickRemark,
      ShipToCode: ship.shipTo ?? undefined,
      PayToCode: input.header.PayToCode || ship.payTo || undefined,
    };
    const errors = validateOffer(header, lines, today, opts);
    if (errors.length) throw new AgentOfferRejection('Datos inválidos. No se creó la oferta.', 422, errors);
    if (conf.serviceCodingEnabled) {
      const coded = await (deps.enforceServiceCoding ?? enforceServiceCoding)({
        sap, companyId: input.companyId, conf, cardCode, shipToCode: header.ShipToCode, lines, typedDescriptions: sanitized.map((l) => l.ItemDescription), today,
      });
      if (coded.errors.length) throw new AgentOfferRejection(coded.errors[0].error, 422, coded.errors);
      lines = coded.lines;
    }
    if (input.validateOnly) {
      return {
        validateOnly: true,
        cardCode,
        cardName: bp.CardName == null ? null : String(bp.CardName),
        subjectReference: reference || null,
        shipToCode: ship.shipTo,
        lines,
        total: lineTotal(lines),
        person: { name: person.name, email: person.email },
      };
    }

    const stamp = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'medium' }).format(deps.now());
    const trace = `${stamp} | Oferta creada por ${person.name ?? person.email} en ${brandName()} con el asistente ${input.agentCode} (borrador)`;
    const quotation = await deps.sapPost<{ DocEntry: number; DocumentLines?: { LineNum: number }[] }>(sap, 'Quotations', buildQuotationPayload(header, lines, today, trace));
    const draft = await deps.sapPost<{ DocEntry: number; DocTotal?: number; CardCode?: string; CardName?: string; DocumentLines?: { ItemDescription?: string; ItemCode?: string }[] }>(
      sap,
      'Drafts',
      buildOfferDraftPayload(header, lines, quotation, today, trace)
    );
    const idRequest = await deps.createDraftOfferRequest(input.companyId, input.userId, { ...draft, Comments: header.Comments, NumAtCard: header.NumAtCard });
    if (!idRequest) throw new AgentOfferRejection(`Se creó la oferta #${draft.DocEntry} en SAP, pero no la solicitud: la empresa no tiene el flujo de oferta.`, 500);
    await deps.db.saveDraft({ companyId: input.companyId, docEntry: draft.DocEntry, quotationDocEntry: quotation.DocEntry, userId: input.userId, idRequest });
    return {
      idRequest,
      docEntry: draft.DocEntry,
      quotationDocEntry: quotation.DocEntry,
      subjectReference: reference || null,
      lines: lines.length,
      total: Number(draft.DocTotal ?? lineTotal(lines)),
      shipToCode: ship.shipTo,
      person: { name: person.name, email: person.email },
    };
  } finally {
    await deps.sapLogout(sap);
  }
}

/** Request body cap: 200 lines with long descriptions fit well below it. */
export const MAX_AGENT_OFFER_BODY_BYTES = 200_000;

/** Shared secret between kronos-mcp and the app. Without it (or if it is weak) the endpoint does not exist. */
export function salesAgentSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const secret = (env.SALES_AGENT_OFFER_SECRET ?? '').trim();
  return secret.length >= 32 ? secret : null;
}

const posInt = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : 0;
};

/** Parses and bounds the body. Returns the input or a Spanish error for the assistant. */
export function parseAgentOfferBody(raw: unknown): { input: AgentOfferInput } | { error: string } {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const companyId = posInt(b.companyId);
  const conversationId = posInt(b.conversationId);
  const messageId = posInt(b.messageId);
  const userId = String(b.userId ?? '').trim();
  const agentCode = String(b.agentCode ?? '').trim().toLowerCase();
  if (!companyId || !conversationId || !messageId || !/^[A-Za-z0-9_-]{1,64}$/.test(userId) || !/^[a-z0-9_-]{1,60}$/.test(agentCode)) {
    return { error: 'Faltan o son inválidos companyId, conversationId, messageId, userId o agentCode.' };
  }
  const header = (b.header && typeof b.header === 'object' ? b.header : {}) as AgentOfferInput['header'];
  const lines = Array.isArray(b.lines) ? (b.lines as AgentOfferInput['lines']) : [];
  if (lines.length > MAX_AGENT_OFFER_LINES) return { error: `Máximo ${MAX_AGENT_OFFER_LINES} líneas por oferta.` };
  return { input: { companyId, conversationId, messageId, userId, agentCode, header, lines, validateOnly: b.validateOnly === true } };
}
