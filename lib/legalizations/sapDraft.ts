import 'server-only';
import { SapError, sapDelete, sapGet, sapGetAll, sapPost, type SapSession } from '../sap/serviceLayer';
import { canWriteInSap, NOT_A_TEST_DATABASE } from '../sap/testDatabaseGuard';
import { CANCELLED_STATE, hasDraftMark, draftMark, type LegalizationDraft } from './draft';
import { codeKey, usualOf } from './invoiceReading';

/**
 * Creates the draft in the legalization tables of the localization add-on, only through the Service Layer.
 * It adds rows. It never changes a legalization that is already there.
 */

const HEADER = 'U_HBT_LEGENC';
const LINE = 'U_HBT_LEGDET';
const POSTED = 3;
const CODE_LENGTH = 10;
/** Another person may take the same number at the same moment. */
const NUMBER_ATTEMPTS = 5;

type Row = Record<string, unknown>;
type Table = typeof HEADER | typeof LINE;
const str = (v: unknown) => String(v ?? '').trim();
const quoted = (v: string) => `'${v.replace(/'/g, "''")}'`;

const query = async (sap: SapSession, path: string): Promise<Row[]> => (await sapGet<{ value?: Row[] }>(sap, path)).value ?? [];

export interface SapDraft {
  code: string;
  state: number;
  journal: string;
  total: number;
  /** Sum of its lines. Different from the total when the draft was left incomplete. */
  linesTotal: number;
  lines: number;
}

/** The live draft of a request: by its number, and by its mark when the number is not known. */
export async function findDraft(sap: SapSession, requestId: number, knownCode?: string | null): Promise<SapDraft | null> {
  const fields = '$select=Code,U_Estado,U_TransId,U_VlrTotal,U_Comentario';
  const known = knownCode ? await query(sap, `${HEADER}?${fields}&$filter=Code eq ${quoted(knownCode)}`) : [];
  const marked = known.length
    ? []
    : (await sapGetAll<Row>(sap, `${HEADER}?${fields}&$filter=contains(U_Comentario,${quoted(draftMark(requestId))})&$orderby=Code desc`)).filter((h) => hasDraftMark(h.U_Comentario, requestId)); // english-check-ignore: SAP field name
  const header = [...known, ...marked].find((h) => Number(h.U_Estado) !== CANCELLED_STATE); // english-check-ignore: SAP field name
  if (!header) return null;
  const lines = await sapGetAll<Row>(sap, `${LINE}?$select=Code,U_VlrTotal&$filter=U_CodeLegEnc eq ${quoted(str(header.Code))}&$orderby=Code asc`);
  return {
    code: str(header.Code),
    state: Number(header.U_Estado), // english-check-ignore: SAP field name
    journal: str(header.U_TransId),
    total: Number(header.U_VlrTotal) || 0,
    linesTotal: lines.reduce((sum, l) => sum + (Number(l.U_VlrTotal) || 0), 0),
    lines: lines.length,
  };
}

/** How accounting fills what the request does not ask: header account and series, and which taxes go to the cost. */
export async function readAccountingUse(sap: SapSession, creditor: string): Promise<{ headerAccount: string; series: number | null; taxesToCost: Set<string> }> {
  const headers = await sapGetAll<Row>(sap, `${HEADER}?$select=Code,U_CardCode,U_AcctCode,U_Series&$filter=U_Estado eq ${POSTED}&$orderby=Code desc`, { cap: 400 });
  const lines = await sapGetAll<Row>(sap, `${LINE}?$select=Code,U_CodeIva,U_AplicaIvaMayVlr&$orderby=Code desc`, { cap: 2000 });
  const own = headers.filter((h) => str(h.U_CardCode) === creditor);
  const usual = (field: string) => (usualOf(own.map((h) => str(h[field]))) ?? usualOf(headers.map((h) => str(h[field]))))?.code ?? '';
  const uses = new Map<string, string[]>();
  for (const l of lines) {
    const tax = codeKey(l.U_CodeIva);
    if (tax) uses.set(tax, [...(uses.get(tax) ?? []), str(l.U_AplicaIvaMayVlr)]); // english-check-ignore: SAP field name
  }
  const series = usual('U_Series');
  return {
    headerAccount: usual('U_AcctCode'),
    series: series ? Number(series) : null,
    taxesToCost: new Set([...uses].filter(([, flags]) => usualOf(flags)?.code === 'Y').map(([tax]) => tax)),
  };
}

const exists = async (sap: SapSession, table: Table, code: string) => (await query(sap, `${table}?$select=Code&$filter=Code eq ${quoted(code)}`)).length > 0;

/** Inserts with the next free number. `onTry` receives each number before SAP does, to undo it if the answer is lost. */
async function insertNumbered(sap: SapSession, table: Table, body: Row, onTry: (code: string) => void = () => undefined): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const [last] = await query(sap, `${table}?$select=Code&$orderby=Code desc&$top=1`);
    const code = String((Number(last?.Code) || 0) + 1).padStart(CODE_LENGTH, '0');
    onTry(code);
    try {
      await sapPost(sap, table, { Code: code, Name: code, ...body });
      return code;
    } catch (error) {
      // Only a number taken by somebody else is tried again. Any other error stops the draft.
      if (!(error instanceof SapError) || attempt >= NUMBER_ATTEMPTS || !(await exists(sap, table, code))) throw error;
    }
  }
}

/** Removes what this attempt created. A header without the mark of the request belongs to somebody else. */
async function undo(sap: SapSession, requestId: number, codes: string[]): Promise<void> {
  for (const code of codes) {
    const [header] = await query(sap, `${HEADER}?$select=Code,U_Estado,U_TransId,U_Comentario&$filter=Code eq ${quoted(code)}`);
    if (!header || !hasDraftMark(header.U_Comentario, requestId) || Number(header.U_Estado) !== 1 || str(header.U_TransId)) continue; // english-check-ignore: SAP field name
    const lines = await sapGetAll<Row>(sap, `${LINE}?$select=Code&$filter=U_CodeLegEnc eq ${quoted(code)}&$orderby=Code asc`);
    for (const line of lines) await sapDelete(sap, `${LINE}(${quoted(str(line.Code))})`);
    await sapDelete(sap, `${HEADER}(${quoted(code)})`);
  }
}

/** The whole draft or nothing. Returns its number. */
export async function writeDraft(sap: SapSession, requestId: number, draft: LegalizationDraft): Promise<string> {
  if (!canWriteInSap(sap.companyDB)) throw new Error(NOT_A_TEST_DATABASE);
  const tried: string[] = [];
  try {
    const code = await insertNumbered(sap, HEADER, draft.header, (c) => tried.push(c));
    for (const line of draft.lines) await insertNumbered(sap, LINE, { U_CodeLegEnc: code, ...line });
    return code;
  } catch (error) {
    await undo(sap, requestId, tried).catch((e) => console.error(`Legalizations: could not undo the draft of request ${requestId}:`, e));
    throw error;
  }
}
