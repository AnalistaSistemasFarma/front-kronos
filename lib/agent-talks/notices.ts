import 'server-only';
import type { Prisma } from '@prisma/client';
import { sql, withMssqlPool } from '../mssqlPool';
import { createAndSendNotifications } from '../notifications';
import { answeredText, noticeText, type Delivery, type Noticed, type ReportNotice, type SentReport } from './notice-text';
import { hasPersonalData } from './personal-data';
import { HAS_TEXT, LIVE_TEXT, listenersOf, recordReadings, SAME_COMPANY, TELL_DAYS, type Listener } from './report-store';
import { lastSummary, reportTopicLabel } from './reports';
import { topicLabel } from './rules';
import { companiesFor } from './service';
import { readersOf, receivers, type TalkSettings } from './settings';
import { findAgent, inTransaction, iso, lockTalks, OPERATOR, run, type AgentRef } from './store';

/**
 * Tells the readers in their own chat that a report arrived. The server writes the message, not the agent: the model does not run,
 * so a report starts nothing. The message, its record and the "told" mark are one transaction, so two servers do not repeat it and
 * a failure leaves the report as not told. Then the next round sends it.
 */

/** The first report goes at once. The ones that come soon after wait and go together. */
export const GROUP_SECONDS = 120;
const MAX_IN_ONE = 20;

let installed = false;
export async function noticesInstalled(): Promise<boolean> {
  if (!installed) {
    installed = await withMssqlPool(async (pool) =>
      Boolean((await pool.request().query<{ id: number | null }>("SELECT OBJECT_ID(N'dbo.agent_talk_report_notice', N'U') AS id")).recordset[0]?.id));
  }
  return installed;
}

const noticed = (kind: 'new' | 'summary') => `EXISTS (SELECT 1 FROM dbo.agent_talk_report_notice n WHERE n.id_report = r.id_report AND n.id_reader = @reader AND n.kind = '${kind}')`;
const FOR_READER = `r.id_to = @to AND ${HAS_TEXT} AND ${SAME_COMPANY} AND r.created_at > DATEADD(DAY, -${TELL_DAYS}, SYSUTCDATETIME())`;
/** Only the record of the notice counts. After the installation, each report of the last days that still has its text comes once more. */
const NEW = `${FOR_READER} AND NOT ${noticed('new')}`;
const FOR_SUMMARY = `${FOR_READER} AND r.created_at <= CONVERT(datetime2(3), @summary, 126) AND ${noticed('new')} AND NOT ${noticed('summary')}`;
const COLUMNS = 'r.id_report AS id, f.display_name AS fromName, r.person_name AS person, r.is_urgent AS urgent';

type Requests = Parameters<Parameters<typeof run>[0]>[0];
interface Reader { idTo: number; listener: Listener; companies: string[]; summary: Date }

const bound = (request: Requests, { idTo, listener, companies, summary }: Reader) => request().input('to', sql.Int, idTo).input('reader', sql.NVarChar(191), listener.id)
  .input('companies', sql.NVarChar(sql.MAX), JSON.stringify(companies)).input('summary', sql.VarChar(23), summary.toISOString().slice(0, 23));

/** The urgent ones enter first when there are more than fit in one round. */
async function select(request: Requests, reader: Reader, where: string): Promise<Noticed[]> {
  const r = await bound(request, reader).query(`
    SELECT TOP (${MAX_IN_ONE}) ${COLUMNS} FROM dbo.agent_talk_report r JOIN dbo.agent f ON f.id_agent = r.id_from WHERE ${where} ORDER BY r.is_urgent DESC, r.id_report;`);
  return r.recordset.map((x) => ({ id: Number(x.id), fromName: x.fromName, person: x.person, urgent: Boolean(x.urgent) })).sort((a, b) => a.id - b.id);
}

/** An unread message of the agent. It does not touch the state of the agent: it can be working on an answer. */
async function post(request: Requests, idAgent: number, idConversation: number, body: string): Promise<number> {
  const r = await request().input('conversation', sql.Int, idConversation).input('agent', sql.Int, idAgent).input('body', sql.NVarChar(sql.MAX), body).query<{ id: number }>(`
    DECLARE @message TABLE (id INT);
    INSERT INTO dbo.chat_message (id_conversation, role, body, created_at, id_agent_author, delivered_at)
    OUTPUT INSERTED.id INTO @message
    VALUES (@conversation, N'agent', @body, SYSUTCDATETIME(), @agent, SYSUTCDATETIME());
    UPDATE dbo.chat_conversation SET last_message_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME() WHERE id = @conversation;
    SELECT id FROM @message;`);
  return r.recordset[0].id;
}

async function postReports(request: Requests, { idTo, listener }: Reader, reports: Noticed[], kind: 'new' | 'summary'): Promise<void> {
  const message = await post(request, idTo, listener.idConversation, noticeText(reports, kind));
  await request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(reports.map((x) => x.id))).input('reader', sql.NVarChar(191), listener.id).input('kind', sql.VarChar(10), kind)
    .input('message', sql.Int, message).query(`
      INSERT INTO dbo.agent_talk_report_notice (id_report, id_reader, kind, id_message)
      SELECT CAST(value AS BIGINT), @reader, @kind, @message FROM OPENJSON(@ids);`);
}

/** Returns the new reports that this call told. */
async function tell(reader: Reader): Promise<Noticed[]> {
  const waiting = await run(async (request) => (await bound(request, reader).query<{ work: number }>(`
    SELECT CASE WHEN EXISTS (SELECT 1 FROM dbo.agent_talk_report r WHERE ${NEW}) OR EXISTS (SELECT 1 FROM dbo.agent_talk_report r WHERE ${FOR_SUMMARY}) THEN 1 ELSE 0 END AS work;`)).recordset[0]?.work === 1);
  if (!waiting) return [];
  return inTransaction(async (request) => {
    await lockTalks(request, `notice:${reader.idTo}:${reader.listener.id}`);
    const fresh = await select(request, reader, NEW);
    if (fresh.length > 0) {
      const last = await bound(request, reader).query<{ recent: number }>(`
        SELECT COUNT(*) AS recent FROM dbo.agent_talk_report_notice n JOIN dbo.agent_talk_report r ON r.id_report = n.id_report
        WHERE n.id_reader = @reader AND n.kind = 'new' AND r.id_to = @to AND n.created_at > DATEADD(SECOND, -${GROUP_SECONDS}, SYSUTCDATETIME());`);
      // The summary waits too, so it has every report of the day.
      if (last.recordset[0].recent > 0 && !fresh.some((x) => x.urgent)) return [];
      await postReports(request, reader, fresh, 'new');
      await recordReadings(request, fresh.map((x) => x.id), reader.listener.id, 'told');
    }
    const day = await select(request, reader, FOR_SUMMARY);
    if (day.length > 0) await postReports(request, reader, day, 'summary');
    return fresh;
  });
}

/** A fixed text: a locked phone shows it. A failure stays in the log, because the message is already in the chat. */
async function push(email: string, agent: { code: string; name: string }, urgent: boolean): Promise<void> {
  try {
    await createAndSendNotifications([email], {
      title: agent.name,
      body: urgent ? 'Llegó un reporte urgente. Toque para leerlo.' : 'Llegó un reporte. Toque para leerlo.',
      url: `/process/chat/${encodeURIComponent(agent.code)}`,
      tag: `agent-talk-report-${agent.code}`,
    }, { skipBell: true });
  } catch (error) {
    console.error('[agent-talks] the push of a report failed:', error);
  }
}

/** Tells every reader of this agent what they have not heard. The access of each person counts at this moment. A failure with one reader does not stop the others. */
export async function tellReaders(agent: AgentRef, settings: TalkSettings, now = new Date()): Promise<void> {
  const readers = readersOf(settings, agent.code);
  if (readers.length === 0) return;
  const summary = lastSummary(now, settings.reportHour);
  for (const listener of await listenersOf(agent.id, readers)) {
    try {
      const companies = await companiesFor(listener.email, [agent.id]);
      if (companies === null) continue;
      const told = await tell({ idTo: agent.id, listener, companies, summary });
      const urgent = told.some((r) => r.urgent);
      if (urgent || (told.length > 0 && settings.pushEveryReport)) await push(listener.email, agent, urgent);
    } catch (error) {
      console.error('[agent-talks] a report was not told, it comes again:', error);
    }
  }
}

/** The scheduler calls it every minute. */
export async function tellAllReaders(settings: TalkSettings | null): Promise<void> {
  if (!settings || (receivers(settings).length === 0 && !settings.tellAnswers) || !(await noticesInstalled())) return;
  for (const code of receivers(settings)) {
    const agent = await findAgent(code);
    if (agent) await tellReaders(agent, settings);
  }
  await tellAnswers(settings);
}

/** After this time an answer is old news. It also stops a long list on the day that the setting goes on. */
const ANSWER_MINUTES = 60;
/** 'direct': a permission already covered the question. After a card, the operator already knows. */
const ANSWERED = `r.status = 'answered' AND r.route = 'direct' AND r.finished_at > DATEADD(MINUTE, -${ANSWER_MINUTES}, SYSUTCDATETIME())
  AND NOT EXISTS (SELECT 1 FROM dbo.agent_talk_answer_notice n WHERE n.id_request = r.id_request)`;

/** One line for the operator of each agent that answered. Only the agent and the topic: no question, no answer and no push. */
export async function tellAnswers(settings: TalkSettings): Promise<void> {
  if (!settings.tellAnswers || !(await noticesInstalled())) return;
  const agents = await run(async (request) => (await request().query<{ id: number }>(`SELECT DISTINCT r.id_to AS id FROM dbo.agent_talk_request r WHERE ${ANSWERED};`)).recordset);
  for (const { id } of agents) {
    try {
      const operator = await run(async (request) => (await request().input('to', sql.Int, id).query<{ id: string; email: string }>(OPERATOR)).recordset[0]);
      const [listener] = operator ? await listenersOf(id, [operator.id]) : [];
      if (!listener || (await companiesFor(listener.email, [id])) === null) continue;
      await inTransaction(async (request) => {
        await lockTalks(request, `answers:${id}`);
        const r = await request().input('to', sql.Int, id).query<{ id: number | string; fromName: string; topic: string; recent: number }>(`
          SELECT TOP (${MAX_IN_ONE}) r.id_request AS id, f.display_name AS fromName, r.topic,
            (SELECT COUNT(*) FROM dbo.agent_talk_answer_notice n JOIN dbo.agent_talk_request q ON q.id_request = n.id_request
              WHERE q.id_to = @to AND n.created_at > DATEADD(SECOND, -${GROUP_SECONDS}, SYSUTCDATETIME())) AS recent
          FROM dbo.agent_talk_request r JOIN dbo.agent f ON f.id_agent = r.id_from WHERE r.id_to = @to AND ${ANSWERED} ORDER BY r.id_request;`);
        if (r.recordset.length === 0 || r.recordset[0].recent > 0) return;
        const message = await post(request, id, listener.idConversation, answeredText(r.recordset.map((x) => ({ fromName: x.fromName, topicLabel: topicLabel(x.topic) }))));
        await request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(r.recordset.map((x) => Number(x.id)))).input('reader', sql.NVarChar(191), listener.id).input('message', sql.Int, message)
          .query('INSERT INTO dbo.agent_talk_answer_notice (id_request, id_reader, id_message) SELECT CAST(value AS BIGINT), @reader, @message FROM OPENJSON(@ids);');
      });
    } catch (error) {
      console.error('[agent-talks] an answer was not told, it comes again:', error);
    }
  }
}

/** The notices of these messages that belong to this person, in the own chat of this person with the agent. */
const MINE = `n.id_reader = @reader AND n.id_message IN (SELECT CAST(value AS INT) FROM OPENJSON(@messages))
  AND EXISTS (SELECT 1 FROM dbo.chat_message m JOIN dbo.chat_conversation c ON c.id = m.id_conversation WHERE m.id = n.id_message AND c.id_user = @reader)`;

/** Which of these messages of the person are notices. The records decide it, not the words of a message. */
export async function noticeIds(user: { id: string }, messages: number[]): Promise<number[]> {
  if (messages.length === 0 || !(await noticesInstalled())) return [];
  const rows = await run(async (request) => (await request().input('reader', sql.NVarChar(191), user.id).input('messages', sql.NVarChar(sql.MAX), JSON.stringify(messages)).query<{ id: number }>(`
    SELECT n.id_message AS id FROM dbo.agent_talk_report_notice n WHERE ${MINE} UNION SELECT n.id_message FROM dbo.agent_talk_answer_notice n WHERE ${MINE};`)).recordset);
  return rows.map((x) => x.id);
}

/** The same for one message, on the connection of the caller. */
export async function isNotice(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, idMessage: number): Promise<boolean> {
  if (!(await noticesInstalled())) return false;
  const rows = await tx.$queryRaw<Array<{ id: number }>>`
    SELECT TOP (1) id_message AS id FROM dbo.agent_talk_report_notice WHERE id_message = ${idMessage}
    UNION ALL SELECT TOP (1) id_message FROM dbo.agent_talk_answer_notice WHERE id_message = ${idMessage};`;
  return rows.length > 0;
}

/** The texts of the notices in a chat, only for the person that got them and with the access that this person has now. */
export async function noticesOf(user: { id: string; email: string }, messages: number[], settings: TalkSettings): Promise<ReportNotice[]> {
  if (messages.length === 0 || !(await noticesInstalled())) return [];
  const rows = await run(async (request) => (await request().input('reader', sql.NVarChar(191), user.id).input('messages', sql.NVarChar(sql.MAX), JSON.stringify(messages)).query(`
    SELECT n.id_message AS idMessage, n.kind, ${COLUMNS}, r.id_to AS idTo, t.code AS [to], r.topic, r.company, ${LIVE_TEXT} AS text, ${iso('r.created_at')} AS at
    FROM dbo.agent_talk_report_notice n JOIN dbo.agent_talk_report r ON r.id_report = n.id_report JOIN dbo.agent f ON f.id_agent = r.id_from JOIN dbo.agent t ON t.id_agent = r.id_to
    WHERE ${MINE} ORDER BY n.id_message, r.id_report;`)).recordset);
  const access = new Map<number, string[] | null>();
  for (const { idTo, to } of rows) if (!access.has(idTo)) access.set(idTo, readersOf(settings, to).includes(user.id) ? await companiesFor(user.email, [idTo]) : null);
  const notices = new Map<number, ReportNotice>();
  for (const x of rows) {
    const companies = access.get(x.idTo);
    if (!companies || (x.company !== null && !companies.includes(x.company))) continue;
    const notice: ReportNotice = notices.get(x.idMessage) ?? { idMessage: x.idMessage, kind: x.kind, reports: [] };
    // The filter can be stricter today than on the day of the report.
    const hidden = x.text !== null && hasPersonalData(x.text);
    notice.reports.push({ id: Number(x.id), fromName: x.fromName, person: x.person, urgent: Boolean(x.urgent), topicLabel: reportTopicLabel(x.topic), company: x.company, text: hidden ? null : x.text, hidden, at: x.at });
    notices.set(x.idMessage, notice);
  }
  // If the record of the reading fails, no text comes out.
  const read = [...notices.values()].flatMap((n) => n.reports.filter((r) => r.text !== null).map((r) => r.id));
  if (read.length > 0) await inTransaction((request) => recordReadings(request, [...new Set(read)], user.id, 'chat'));
  return [...notices.values()];
}

export interface Look { message: number; report: number }

/** The person had the text of these reports in front. Only the browser of the person calls this: an agent has no session. */
export async function markSeen(user: { id: string; email: string }, looks: Look[], settings: TalkSettings): Promise<void> {
  const notices = await noticesOf(user, [...new Set(looks.map((x) => x.message))], settings);
  const visible = looks.filter((x) => notices.some((n) => n.idMessage === x.message && n.reports.some((r) => r.id === x.report && r.text !== null)));
  if (visible.length === 0) return;
  await run(async (request) => request().input('reader', sql.NVarChar(191), user.id)
    .input('seen', sql.NVarChar(sql.MAX), JSON.stringify(visible.map((x) => ({ m: x.message, r: x.report })))).query(`
      UPDATE n SET seen_at = SYSUTCDATETIME() FROM dbo.agent_talk_report_notice n
      JOIN OPENJSON(@seen) WITH (m INT, r BIGINT) s ON s.m = n.id_message AND s.r = n.id_report WHERE n.id_reader = @reader AND n.seen_at IS NULL;`));
}

/** The group window and two rounds of the scheduler fit here. After it, the notice takes longer than usual. */
const LATE_MINUTES = 5;

/** What happened with the reports that this person sent: from one chat, or one report. */
export async function sentReports(by: { person: string } & ({ idConversation: number } | { id: number }), settings: TalkSettings): Promise<SentReport[]> {
  if (!Object.values(settings.reports).some((people) => people.includes(by.person)) || !(await noticesInstalled())) return [];
  const [column, value] = 'id' in by ? ['id_report', by.id] : ['id_conversation', by.idConversation];
  const rows = await run(async (request) => (await request().input('person', sql.NVarChar(191), by.person).input('value', sql.BigInt, value).query(`
    SELECT TOP (50) r.id_report AS id, r.id_message AS idMessage, r.id_to AS idTo, t.code AS [to], t.display_name AS toName, r.topic, r.company, r.status, r.result, ${iso('r.created_at')} AS at,
      CASE WHEN r.created_at < DATEADD(MINUTE, -${LATE_MINUTES}, SYSUTCDATETIME()) THEN 1 ELSE 0 END AS late,
      CASE WHEN r.created_at < DATEADD(DAY, -${TELL_DAYS}, SYSUTCDATETIME()) THEN 1 ELSE 0 END AS expired,
      CASE WHEN EXISTS (SELECT 1 FROM dbo.agent_talk_report_notice n WHERE n.id_report = r.id_report AND n.kind = 'new') THEN 1 ELSE 0 END AS told,
      (SELECT ${iso('MIN(n.seen_at)')} FROM dbo.agent_talk_report_notice n WHERE n.id_report = r.id_report) AS seenAt
    FROM dbo.agent_talk_report r JOIN dbo.agent t ON t.id_agent = r.id_to WHERE r.id_person = @person AND r.${column} = @value ORDER BY r.id_report DESC;`)).recordset);
  const sent: SentReport[] = [];
  for (const x of rows) {
    const state: Delivery = x.status === 'refused' ? (x.result === 'personal-data' ? 'personal-data' : 'refused')
      : x.told === 1 ? 'told' : !(await hasReader(x.idTo, x.to, x.company, settings)) ? 'no-reader' : x.expired === 1 ? 'expired' : x.late === 1 ? 'late' : 'waiting';
    sent.push({ id: Number(x.id), idMessage: x.idMessage, toName: x.toName, topicLabel: reportTopicLabel(x.topic), at: x.at, state, seenAt: x.seenAt });
  }
  return sent;
}

async function hasReader(idTo: number, to: string, company: string | null, settings: TalkSettings): Promise<boolean> {
  for (const listener of await listenersOf(idTo, readersOf(settings, to))) {
    const companies = await companiesFor(listener.email, [idTo]);
    if (companies !== null && (company === null || companies.includes(company))) return true;
  }
  return false;
}
