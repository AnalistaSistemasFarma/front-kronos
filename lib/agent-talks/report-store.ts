import 'server-only';
import { sql } from '../mssqlPool';
import { reportHash, type Report } from './reports';
import type { TalkSettings } from './settings';
import { EXCERPT_LENGTH, excerptOf, inTransaction, iso, lockTalks, run, TalkError, TODAY, WORKING_FOR_OTHERS, type Excerpt } from './store';

/** Reports between agents: every read and write. A report never changes after it is stored; only its text ends. */

export interface StoredReport {
  id: number;
  status: 'received' | 'refused';
  result: string | null;
  text: string | null;
}

export interface ReportInput {
  report: Report;
  from: number;
  to: number;
  person: { id: string; name: string; email: string };
  /** 'person' or 'personal-data'. The text of a refused report is not stored. */
  refusal: string | null;
}

export const LIVE_TEXT = 'CASE WHEN r.text_until > SYSUTCDATETIME() THEN r.body END';

/** Stores one report. The same key and the same content give the same row. Refused reports count in the daily limit. */
export async function createReport({ report, from, to, person, refusal }: ReportInput, settings: TalkSettings): Promise<StoredReport> {
  const hash = reportHash(report);
  return inTransaction(async (request) => {
    // The limit is per person over every agent, so the lock is per person too.
    await lockTalks(request, `report:${person.id}`);
    const known = await request().input('from', sql.Int, from).input('key', sql.VarChar(64), report.key)
      .query(`SELECT r.id_report AS id, r.status, r.result, r.body_hash AS hash, ${LIVE_TEXT} AS text FROM dbo.agent_talk_report r WHERE r.id_from = @from AND r.request_key = @key;`);
    const old = known.recordset[0];
    if (old) {
      // eslint-disable-next-line security/detect-possible-timing-attacks -- a public digest of the text, not a secret
      if (old.hash !== hash) throw new TalkError('Esa clave ya se usó con otro reporte.', 409);
      return { id: Number(old.id), status: old.status, result: old.result, text: old.text };
    }
    const busy = await request().input('from', sql.Int, from).input('person', sql.NVarChar(191), person.id).query<{ working: number }>(WORKING_FOR_OTHERS);
    if (busy.recordset[0].working > 0) throw new TalkError('Este agente está respondiendo a otro agente. Intente después.', 403);
    const used = await request().input('person', sql.NVarChar(191), person.id)
      .query<{ reports: number }>(`SELECT COUNT(*) AS reports FROM dbo.agent_talk_report WHERE id_person = @person AND created_at >= ${TODAY};`);
    if (used.recordset[0].reports >= settings.reportsPerDay) throw new TalkError(`Se alcanzó el límite de ${settings.reportsPerDay} reportes por día.`, 429);

    const status = refusal === null ? 'received' : 'refused';
    const text = refusal === null ? report.text : null;
    const r = await request().input('from', sql.Int, from).input('to', sql.Int, to).input('person', sql.NVarChar(191), person.id)
      .input('name', sql.NVarChar(255), person.name.slice(0, 255)).input('email', sql.NVarChar(255), person.email).input('conversation', sql.Int, report.idConversation)
      .input('message', sql.Int, report.idMessage).input('key', sql.VarChar(64), report.key).input('hash', sql.Char(64), hash).input('topic', sql.VarChar(40), report.topic)
      .input('company', sql.VarChar(20), report.company).input('urgent', sql.Bit, report.urgent).input('body', sql.NVarChar(sql.MAX), text)
      .input('status', sql.VarChar(10), status).input('result', sql.VarChar(20), refusal).input('days', sql.Int, settings.textDays).query<{ id: number | string }>(`
        INSERT INTO dbo.agent_talk_report (id_from, id_to, id_person, person_name, person_email, id_conversation, id_message, request_key, body_hash, topic, company, is_urgent, body, status, result, text_until)
        OUTPUT INSERTED.id_report AS id
        VALUES (@from, @to, @person, @name, @email, @conversation, @message, @key, @hash, @topic, @company, @urgent, @body, @status, @result, DATEADD(DAY, @days, SYSUTCDATETIME()));`);
    return { id: Number(r.recordset[0].id), status, result: refusal, text };
  });
}

export interface ReceivedReport {
  id: number;
  from: string;
  fromName: string;
  person: string;
  topic: string;
  company: string | null;
  urgent: boolean;
  text: string;
  at: string;
}

const RECEIVED = `r.id_report AS id, f.code AS [from], f.display_name AS fromName, r.person_name AS person, r.topic, r.company, r.is_urgent AS urgent, r.body AS text, ${iso('r.created_at')} AS at`;
export const HAS_TEXT = "r.status = 'received' AND r.body IS NOT NULL AND r.text_until > SYSUTCDATETIME()";
export const SAME_COMPANY = '(r.company IS NULL OR r.company IN (SELECT value FROM OPENJSON(@companies)))';
const toReceived = (x: ReceivedReport): ReceivedReport => ({
  id: Number(x.id), from: x.from, fromName: x.fromName, person: x.person, topic: x.topic, company: x.company, urgent: Boolean(x.urgent), text: x.text, at: x.at,
});

/** The newest reports for one reader, of the companies of this person. The readings are recorded in the same transaction. */
export async function readReports(idTo: number, reader: string, companies: string[], before: number | null): Promise<ReceivedReport[]> {
  return inTransaction(async (request) => {
    const r = await request().input('to', sql.Int, idTo).input('companies', sql.NVarChar(sql.MAX), JSON.stringify(companies)).input('before', sql.BigInt, before).query(`
      SELECT TOP (20) ${RECEIVED} FROM dbo.agent_talk_report r JOIN dbo.agent f ON f.id_agent = r.id_from
      WHERE r.id_to = @to AND ${HAS_TEXT} AND ${SAME_COMPANY} AND (@before IS NULL OR r.id_report < @before) ORDER BY r.id_report DESC;`);
    const found = r.recordset.map(toReceived);
    if (found.length > 0) await recordReadings(request, found.map((x) => x.id), reader, 'chat');
    return found;
  });
}

type Requests = Parameters<Parameters<typeof inTransaction>[0]>[0];
/** `audit` is each opening, or once for the texts of a list. The other two are once for each person and report. The range lock stops a second row at the same time. */
export async function recordReadings(request: Requests, ids: number[], person: string, kind: 'told' | 'chat' | 'audit', once = kind !== 'audit'): Promise<void> {
  await request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)).input('reader', sql.NVarChar(191), person).input('kind', sql.VarChar(10), kind).input('once', sql.Bit, once).query(`
    INSERT INTO dbo.agent_talk_report_reading (id_report, id_reader, kind)
    SELECT r.id_report, @reader, @kind FROM dbo.agent_talk_report r WHERE r.id_report IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))
      AND (@once = 0 OR NOT EXISTS (SELECT 1 FROM dbo.agent_talk_report_reading x WITH (UPDLOCK, HOLDLOCK) WHERE x.id_report = r.id_report AND x.id_reader = @reader AND x.kind = @kind));`);
}

export interface Listener {
  id: string;
  email: string;
  idConversation: number;
}

/** The people with an own chat with this agent, inside the list. */
export async function listenersOf(idAgent: number, people: string[]): Promise<Listener[]> {
  return run(async (request) => {
    const r = await request().input('agent', sql.Int, idAgent).input('people', sql.NVarChar(sql.MAX), JSON.stringify(people)).query<Listener>(`
      SELECT u.id, u.email, MAX(c.id) AS idConversation FROM dbo.chat_conversation c JOIN dbo.[user] u ON u.id = c.id_user AND u.isActive = 1
      WHERE c.id_agent = @agent AND c.kind = 'direct' AND c.archived = 0 AND u.id IN (SELECT value FROM OPENJSON(@people)) GROUP BY u.id, u.email;`);
    return r.recordset;
  });
}

/** Nobody hears a report later than this: a new listener does not get the old ones. */
export const TELL_DAYS = 3;

/** What this person has not heard: the urgent ones, and the other ones that came before the last summary. */
export async function untold(idTo: number, person: string, companies: string[], summary: Date): Promise<ReceivedReport[]> {
  return run(async (request) => {
    const r = await request().input('to', sql.Int, idTo).input('person', sql.NVarChar(191), person).input('companies', sql.NVarChar(sql.MAX), JSON.stringify(companies))
      .input('summary', sql.VarChar(23), summary.toISOString().slice(0, 23)).query(`
        SELECT TOP (50) ${RECEIVED} FROM dbo.agent_talk_report r JOIN dbo.agent f ON f.id_agent = r.id_from
        WHERE r.id_to = @to AND ${HAS_TEXT} AND ${SAME_COMPANY} AND r.created_at > DATEADD(DAY, -${TELL_DAYS}, SYSUTCDATETIME())
          AND (r.is_urgent = 1 OR r.created_at <= CONVERT(datetime2(3), @summary, 126))
          AND NOT EXISTS (SELECT 1 FROM dbo.agent_talk_report_reading x WHERE x.id_report = r.id_report AND x.id_reader = @person AND x.kind = 'told')
        ORDER BY r.id_report;`);
    return r.recordset.map(toReceived);
  });
}

/** The agent already told these reports to the person of this conversation. */
export async function markReportsTold(idAgent: number, idConversation: number, ids: number[]): Promise<boolean> {
  return inTransaction(async (request) => {
    const r = await request().input('agent', sql.Int, idAgent).input('conversation', sql.Int, idConversation)
      .query<{ person: string }>("SELECT id_user AS person FROM dbo.chat_conversation WHERE id = @conversation AND id_agent = @agent AND kind = 'direct';");
    if (!r.recordset[0]) return false;
    const mine = await request().input('agent', sql.Int, idAgent).input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
      .query<{ id: number | string }>('SELECT id_report AS id FROM dbo.agent_talk_report WHERE id_to = @agent AND id_report IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids));');
    if (mine.recordset.length === 0) return false;
    await recordReadings(request, mine.recordset.map((x) => Number(x.id)), r.recordset[0].person, 'told');
    return true;
  });
}

/** The audit, without texts. */
export async function listReports(before: number | null, withSeen: boolean, take = 50) {
  return run(async (request) => {
    const r = await request().input('before', sql.BigInt, before).input('take', sql.Int, take).query(`
      SELECT TOP (@take) r.id_report AS id, f.code AS [from], f.display_name AS fromName, t.code AS [to], t.display_name AS toName, r.person_name AS person, r.topic, r.company, r.is_urgent AS urgent,
        r.status, r.result, ${iso('r.created_at')} AS at, h.told, ${iso('h.toldAt')} AS toldAt, ${withSeen ? `(SELECT ${iso('MIN(n.seen_at)')} FROM dbo.agent_talk_report_notice n WHERE n.id_report = r.id_report)` : 'NULL'} AS seenAt
      FROM dbo.agent_talk_report r JOIN dbo.agent f ON f.id_agent = r.id_from JOIN dbo.agent t ON t.id_agent = r.id_to
      CROSS APPLY (SELECT COUNT(*) AS told, MIN(x.read_at) AS toldAt FROM dbo.agent_talk_report_reading x WHERE x.id_report = r.id_report AND x.kind = 'told') h
      WHERE @before IS NULL OR r.id_report < @before ORDER BY r.id_report DESC;`);
    return r.recordset.map((x) => ({ ...x, id: Number(x.id), urgent: Boolean(x.urgent) }));
  });
}

/** The start of the texts of a page of the audit. One record for each reader and report, also when the list loads again. If it fails, no text comes out. */
export async function readReportExcerpts(ids: number[], reader: string): Promise<Map<number, Excerpt>> {
  if (ids.length === 0) return new Map();
  return inTransaction(async (request) => {
    const r = await request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)).input('length', sql.Int, EXCERPT_LENGTH + 1).query<{ id: number | string; text: string }>(`
      SELECT r.id_report AS id, LEFT(r.body, @length) AS text FROM dbo.agent_talk_report r WHERE r.id_report IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids)) AND ${HAS_TEXT};`);
    const found = r.recordset.map((x) => ({ id: Number(x.id), text: x.text }));
    if (found.length > 0) await recordReadings(request, found.map((x) => x.id), reader, 'audit', true);
    return new Map(found.map((x) => [x.id, { text: excerptOf(x.text), answer: null }]));
  });
}

/** One text for the audit. If the record of the reading fails, the text does not come out. */
export async function readReportText(id: number, reader: string, withSeen: boolean): Promise<{ text: string | null; textUntil: string } | null> {
  return inTransaction(async (request) => {
    await recordReadings(request, [id], reader, 'audit');
    // "Seen" is only for a person that got the notice. Another reader of the audit changes nothing.
    if (withSeen) await request().input('id', sql.BigInt, id).input('reader', sql.NVarChar(191), reader).query('UPDATE dbo.agent_talk_report_notice SET seen_at = SYSUTCDATETIME() WHERE id_report = @id AND id_reader = @reader AND seen_at IS NULL;');
    const r = await request().input('id', sql.BigInt, id)
      .query<{ text: string | null; textUntil: string }>(`SELECT ${LIVE_TEXT} AS text, ${iso('r.text_until')} AS textUntil FROM dbo.agent_talk_report r WHERE r.id_report = @id;`);
    return r.recordset[0] ?? null;
  });
}
