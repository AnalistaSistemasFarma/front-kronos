import 'server-only';
import { sql, withMssqlPool } from '../mssqlPool';
import {
  ANY_TOPIC, canAlways, cardHash, defaultPermission, isUnlimited, generalFor, isExplicit, limitsOf, MAX_PER_MESSAGE, mayAsk, questionHash, routeOf, withTopic,
  type Ask, type Choice, type Permission, type PermissionInput, type Route, type TopicGrant,
} from './rules';
import { isSamePermission } from './rules';
import { reportersFor, type TalkSettings } from './settings';

/**
 * Questions between agents: every read and write. The database clock decides what expired. A question moves forward only:
 * waiting (card) -> pending -> claimed -> working -> answered | refused | failed | expired.
 */

export class TalkError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export const iso = (column: string) => `CONVERT(varchar(23), ${column}, 126) + 'Z'`;
/** The start of today in Bogota, in UTC. */
export const TODAY = 'DATEADD(HOUR, 5, CAST(CAST(DATEADD(HOUR, -5, SYSUTCDATETIME()) AS DATE) AS DATETIME2(3)))';
const LEASE_SECONDS = 20;
const MAX_ATTEMPTS = 3;
/** Refused tries have their own limits, for one message and for one day, over every agent that is asked. They never use the ones of a permission. */
export const MAX_REFUSED_PER_MESSAGE = 5;
export const MAX_REFUSED_PER_DAY = 30;
/** Refused before it left. An agent that is not connected had the permission, so that question counts as a permitted one. */
const REFUSED_TRY = "(route = 'none' AND COALESCE(result, '') <> 'not-connected')";
/** An agent is connected when it asked for its questions a short time ago. One call lasts 25 s at most. */
export const PRESENT_SECONDS = 90;
const PRESENCE_WRITE_SECONDS = 30;
/** An agent works on a question from the delivery on. A delivery without acknowledgement counts only during its lease. */
export const IN_WORK = "(status = 'working' OR (status = 'claimed' AND lease_until > SYSUTCDATETIME())) AND expires_at > SYSUTCDATETIME()";

export type Request = () => sql.Request;

let installed = false;
async function requireTables(pool: sql.ConnectionPool): Promise<void> {
  if (installed) return;
  const r = await pool.request().query<{ id: number | null }>("SELECT OBJECT_ID(N'dbo.agent_talk_presence', N'U') AS id");
  if (!r.recordset[0]?.id) throw new TalkError('Las conversaciones entre agentes todavía no están instaladas en este ambiente.', 503);
  installed = true;
}

export async function inTransaction<T>(work: (request: Request) => Promise<T>): Promise<T> {
  return withMssqlPool(async (pool) => {
    await requireTables(pool);
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const result = await work(() => new sql.Request(tx));
      await tx.commit();
      return result;
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      throw error;
    }
  });
}

export async function run<T>(work: (request: Request) => Promise<T>): Promise<T> {
  return withMssqlPool(async (pool) => {
    await requireTables(pool);
    return work(() => pool.request());
  });
}

/** Questions, decisions and permissions of one asking agent go one after the other. */
export const lockAsker = (request: Request, idFrom: number) => lockTalks(request, String(idFrom));

export async function lockTalks(request: Request, name: string): Promise<void> {
  const r = await request().input('name', sql.NVarChar(255), `agent-talks:${name}`)
    .query<{ held: number }>("DECLARE @r INT; EXEC @r = sp_getapplock @Resource = @name, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 5000; SELECT @r AS held;");
  if (!(r.recordset[0]?.held >= 0)) throw new TalkError('El sistema está ocupado. Intente de nuevo.', 503);
}

export interface PermissionRow { id_to: number | null; is_blocked: boolean; all_topics: boolean; topics_json: string; max_per_day: number; ends_at: string | null }

/** A broken row gives no topic, never every topic. */
function topicsOf(json: string): TopicGrant[] {
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    return value.filter((g): g is TopicGrant => typeof g?.topic === 'string' && (g.companies === null || Array.isArray(g.companies)));
  } catch {
    return [];
  }
}
export const toPermission = (r: PermissionRow): Permission =>
  ({ idTo: r.id_to, blocked: r.is_blocked, allTopics: r.all_topics, topics: topicsOf(r.topics_json), maxPerDay: r.max_per_day, endsAt: r.ends_at });

async function permissionsOf(request: Request, idFrom: number, idTo: number): Promise<{ general: Permission | null; pair: Permission | null; now: Date }> {
  const r = await request().input('from', sql.Int, idFrom).input('to', sql.Int, idTo).query<PermissionRow & { now: string }>(`
    SELECT n.now, p.id_to, p.is_blocked, p.all_topics, p.topics_json, p.max_per_day, ${iso('p.ends_at')} AS ends_at
    FROM (SELECT ${iso('SYSUTCDATETIME()')} AS now) n
    LEFT JOIN dbo.agent_talk_permission p ON p.id_from = @from AND (p.id_to = @to OR p.id_to IS NULL);`);
  const rows = r.recordset.filter((x) => x.topics_json !== null).map(toPermission);
  return { general: generalFor(rows.find((p) => p.idTo === null) ?? null), pair: rows.find((p) => p.idTo === idTo) ?? null, now: new Date(r.recordset[0].now) };
}

const OPEN_STATES = "('waiting', 'pending', 'claimed', 'working')";
const CLOSED_STATES = "('answered', 'refused', 'expired', 'failed')";
/** A question after its time, or after its last delivery without an acknowledgement, counts as expired, also before `closeExpired` writes it. */
const OVERDUE = `((r.status IN ${OPEN_STATES} AND r.expires_at <= SYSUTCDATETIME()) OR (r.status = 'claimed' AND r.attempts >= ${MAX_ATTEMPTS} AND r.lease_until <= SYSUTCDATETIME()))`;

/** Writes what expired. Small batches: it runs with the normal traffic. The reads do not depend on it. */
async function closeExpired(request: Request): Promise<void> {
  await request().query(`
    UPDATE TOP (200) r SET status = 'expired', result = CASE r.status WHEN 'waiting' THEN 'card-expired' ELSE 'timeout' END,
      lease_token = NULL, finished_at = SYSUTCDATETIME()
    FROM dbo.agent_talk_request r WITH (READPAST) WHERE ${OVERDUE};
    UPDATE TOP (200) dbo.agent_talk_card WITH (READPAST) SET status = 'expired' WHERE status = 'open' AND expires_at <= SYSUTCDATETIME();`);
}

const PURGE_BATCH = 500;
const MAX_BATCHES = 200;

async function purge(request: Request, change: string): Promise<number> {
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i += 1) {
    const done = await request().query(`UPDATE TOP (${PURGE_BATCH}) ${change} AND text_until <= SYSUTCDATETIME();`);
    total += done.rowsAffected[0];
    if (done.rowsAffected[0] < PURGE_BATCH) break;
  }
  return total;
}

/**
 * The scheduler calls it every hour, also when the feature is off: a text never stays longer than its time. Returns the texts that
 * it deleted. Without the tables it does nothing.
 */
export async function maintainTalks(): Promise<number> {
  return withMssqlPool(async (pool) => {
    const request: Request = () => pool.request();
    const r = await request().query<{ id: number | null }>("SELECT OBJECT_ID(N'dbo.agent_talk_request', N'U') AS id");
    if (!r.recordset[0]?.id) return 0;
    await closeExpired(request);
    const texts = await purge(request, 'dbo.agent_talk_request WITH (READPAST) SET question = NULL, answer = NULL WHERE question IS NOT NULL');
    const reports = await request().query<{ id: number | null }>("SELECT OBJECT_ID(N'dbo.agent_talk_report', N'U') AS id");
    return texts + (reports.recordset[0]?.id ? await purge(request, 'dbo.agent_talk_report WITH (READPAST) SET body = NULL WHERE body IS NOT NULL') : 0);
  });
}

export interface TalkResult {
  id: number;
  status: string;
  result: string | null;
  answer: string | null;
}

const RESULT = `r.id_request AS id, CASE WHEN ${OVERDUE} THEN 'expired' ELSE r.status END AS status,
  CASE WHEN ${OVERDUE} THEN CASE r.status WHEN 'waiting' THEN 'card-expired' ELSE 'timeout' END ELSE r.result END AS result, CASE WHEN r.text_until > SYSUTCDATETIME() THEN r.answer END AS answer`;
/** The column of the result holds 20 characters. */
const LONG_CODE = 'no-company-connection';
const SHORT_CODE = 'no-company-conn';
const storedCode = (code: string) => (code === LONG_CODE ? SHORT_CODE : code);
const readCode = (code: string | null) => (code === SHORT_CODE ? LONG_CODE : code);
const toResult = (x: { id: number | string; status: string; result: string | null; answer: string | null }): TalkResult =>
  ({ id: Number(x.id), status: x.status, result: readCode(x.result), answer: x.status === 'answered' ? x.answer : null });

export interface AgentRef {
  id: number;
  code: string;
  name: string;
}

export async function findAgent(code: string): Promise<AgentRef | null> {
  return run(async (request) => {
    const r = await request().input('code', sql.NVarChar(60), code)
      .query<AgentRef>('SELECT id_agent AS id, code, display_name AS name FROM dbo.agent WHERE code = @code AND is_active = 1;');
    return r.recordset[0] ?? null;
  });
}

export async function activeAgents(): Promise<Array<AgentRef & { avatarUrl: string | null; avatarAt: Date | null }>> {
  return run(async (request) => (await request().query('SELECT id_agent AS id, code, display_name AS name, avatar_url AS avatarUrl, avatar_updated_at AS avatarAt FROM dbo.agent WHERE is_active = 1 ORDER BY display_name;')).recordset);
}

/** The active person that answers for the agent. */
export const OPERATOR = `
  SELECT TOP (1) u.id, u.email FROM dbo.agent_profile p JOIN dbo.[user] u ON LOWER(u.email) = LOWER(LTRIM(RTRIM(p.owner_email))) AND u.isActive = 1
  WHERE p.id_agent = @to`;

export interface AskInput {
  ask: Ask;
  from: number;
  to: number;
  person: { id: string; name: string; email: string };
  /** Refused before the permissions: 'person', 'blocked' or 'personal-data'. */
  refusal: string | null;
}

export const WORKING_FOR_OTHERS = `
  SELECT COUNT(*) AS working FROM dbo.agent_talk_request WHERE id_to = @from AND id_person = @person AND ${IN_WORK};`;

/** The agent asks for its questions. It writes at most once every 30 seconds. */
export async function recordPresence(idAgent: number): Promise<void> {
  await run((request) => request().input('agent', sql.Int, idAgent).query(`
    IF NOT EXISTS (SELECT 1 FROM dbo.agent_talk_presence WHERE id_agent = @agent AND last_poll_at > DATEADD(SECOND, -${PRESENCE_WRITE_SECONDS}, SYSUTCDATETIME()))
    BEGIN
      UPDATE dbo.agent_talk_presence SET last_poll_at = SYSUTCDATETIME() WHERE id_agent = @agent;
      IF @@ROWCOUNT = 0
        INSERT INTO dbo.agent_talk_presence (id_agent, last_poll_at)
        SELECT @agent, SYSUTCDATETIME() WHERE NOT EXISTS (SELECT 1 FROM dbo.agent_talk_presence WITH (UPDLOCK, HOLDLOCK) WHERE id_agent = @agent);
    END;`));
}

/** An agent that works on a question may not ask for more until it ends, so this work counts too. */
async function isConnected(request: Request, idAgent: number): Promise<boolean> {
  const r = await request().input('agent', sql.Int, idAgent).query<{ connected: number }>(`
    SELECT CASE WHEN EXISTS (SELECT 1 FROM dbo.agent_talk_presence WHERE id_agent = @agent AND last_poll_at > DATEADD(SECOND, -${PRESENT_SECONDS}, SYSUTCDATETIME()))
      OR EXISTS (SELECT 1 FROM dbo.agent_talk_request WHERE id_to = @agent AND ${IN_WORK}) THEN 1 ELSE 0 END AS connected;`);
  return r.recordset[0]?.connected === 1;
}

/** A stopped try is not recorded. The text does not say why, so it teaches nothing about the permissions. */
async function requireTriesLeft(request: Request, idFrom: number, idMessage: number): Promise<void> {
  const r = await request().input('from', sql.Int, idFrom).input('message', sql.Int, idMessage).query<{ day: number; message: number }>(`
    SELECT COUNT(CASE WHEN created_at >= ${TODAY} THEN 1 END) AS day, COUNT(CASE WHEN id_message = @message THEN 1 END) AS message
    FROM dbo.agent_talk_request AS refused_tries
    WHERE id_from = @from AND ${REFUSED_TRY} AND (created_at >= ${TODAY} OR id_message = @message);`);
  const used = r.recordset[0];
  if (used.day >= MAX_REFUSED_PER_DAY || used.message >= MAX_REFUSED_PER_MESSAGE) throw new TalkError('Se alcanzó el límite de preguntas. Intente después.', 429);
}

/** Records one question and decides its way. The same key and the same question give the same row. */
export async function createQuestion({ ask, from, to, person, refusal }: AskInput, settings: TalkSettings): Promise<TalkResult> {
  const hash = questionHash(ask);
  return inTransaction(async (request) => {
    await lockAsker(request, from);
    await closeExpired(request);
    const known = await request().input('from', sql.Int, from).input('key', sql.VarChar(64), ask.key)
      .query(`SELECT ${RESULT}, r.question_hash AS hash FROM dbo.agent_talk_request r WHERE r.id_from = @from AND r.request_key = @key;`);
    if (known.recordset[0]) {
      // eslint-disable-next-line security/detect-possible-timing-attacks -- a public digest of the text, not a secret
      if (known.recordset[0].hash !== hash) throw new TalkError('Esa clave ya se usó con otra pregunta.', 409);
      return toResult(known.recordset[0]);
    }

    // Depth 1: an agent that works for this person on a question of another agent asks nobody.
    const busy = await request().input('from', sql.Int, from).input('person', sql.NVarChar(191), person.id).query<{ working: number }>(WORKING_FOR_OTHERS);
    if (busy.recordset[0].working > 0) throw new TalkError('Este agente está respondiendo a otro agente. Intente después.', 403);

    const { general, pair, now } = await permissionsOf(request, from, to);
    const limits = limitsOf(general, pair, ask.topic, ask.company, now, settings.openByDefault);
    const route = refusal ? 'none' : routeOf(general, pair, ask.topic, ask.company, now, settings.openByDefault);
    if (route !== 'direct') await requireTriesLeft(request, from, ask.idMessage);
    const used = await request().input('from', sql.Int, from).input('to', sql.Int, to).input('message', sql.Int, ask.idMessage)
      .query<{ agent: number; pair: number; message: number }>(`
        SELECT COUNT(*) AS agent, COALESCE(SUM(CASE WHEN id_to = @to THEN 1 ELSE 0 END), 0) AS pair,
          (SELECT COUNT(*) FROM dbo.agent_talk_request WHERE id_from = @from AND id_message = @message AND NOT ${REFUSED_TRY}) AS message
        FROM dbo.agent_talk_request
        WHERE id_from = @from AND created_at >= ${TODAY} AND NOT ${REFUSED_TRY};`);
    // All the topics, by a line or by default, exist to consult several agents for one message.
    const perMessage = (pair === null || pair.allTopics) && routeOf(general, pair, ANY_TOPIC, null, now, settings.openByDefault) === 'direct' ? settings.generalPerMessage : MAX_PER_MESSAGE;
    if (used.recordset[0].message >= perMessage) throw new TalkError(`Un mensaje permite ${perMessage} preguntas a otros agentes.`, 429);
    if (limits.some((limit) => used.recordset[0][limit.scope] >= limit.perDay)) throw new TalkError('Se alcanzó el límite diario de preguntas.', 429);

    let result = refusal ?? (route === 'direct' ? null : route);
    // It says so at once: nobody waits for the answer of an agent that does not read its questions.
    if (route === 'direct' && !(await isConnected(request, to))) result = 'not-connected';
    const inserted = await request().input('from', sql.Int, from).input('to', sql.Int, to).input('person', sql.NVarChar(191), person.id)
      .input('name', sql.NVarChar(255), person.name.slice(0, 255)).input('email', sql.NVarChar(255), person.email).input('conversation', sql.Int, ask.idConversation)
      .input('message', sql.Int, ask.idMessage).input('key', sql.VarChar(64), ask.key).input('hash', sql.Char(64), hash).input('topic', sql.VarChar(40), ask.topic)
      .input('company', sql.VarChar(20), ask.company)
      // The text of a refused question with personal data stays out of the database.
      .input('question', sql.NVarChar(sql.MAX), result === 'personal-data' ? null : ask.question)
      .input('status', sql.VarChar(10), result ? 'refused' : 'pending').input('result', sql.VarChar(20), result).input('route', sql.VarChar(10), result ? 'none' : 'direct')
      .input('timeout', sql.Int, settings.timeoutSeconds).input('days', sql.Int, settings.textDays)
      .query(`
        INSERT INTO dbo.agent_talk_request (id_from, id_to, id_person, person_name, person_email, id_conversation, id_message, request_key, question_hash, topic, company,
          question, status, result, route, finished_at, expires_at, text_until)
        OUTPUT inserted.id_request AS id, inserted.status, inserted.result, inserted.answer
        SELECT @from, @to, @person, @name, @email, @conversation, @message, @key, @hash, @topic, @company, @question, @status, @result, @route,
          CASE WHEN @status = 'refused' THEN SYSUTCDATETIME() END,
          DATEADD(SECOND, @timeout, SYSUTCDATETIME()), DATEADD(DAY, @days, SYSUTCDATETIME());`);
    return toResult(inserted.recordset[0]);
  });
}

/** Only the agent that asked reads the result. */
export async function readResult(idFrom: number, id: number): Promise<TalkResult | null> {
  return run(async (request) => {
    const r = await request().input('from', sql.Int, idFrom).input('id', sql.BigInt, id).query(`
      SELECT ${RESULT} FROM dbo.agent_talk_request r WHERE r.id_request = @id AND r.id_from = @from;`);
    return r.recordset[0] ? toResult(r.recordset[0]) : null;
  });
}

export interface Delivery {
  id: number;
  token: string;
  from: string;
  fromName: string;
  idFrom: number;
  to: string;
  person: { id: string; name: string; email: string };
  topic: string;
  company: string | null;
  question: string;
  /** How it passed. 'pair': a topic that a stored permission of this pair names. */
  route: string;
  at: string;
  expiresAt: string;
}

/**
 * Takes the oldest question of this agent. Nothing is lost if the agent stops before the acknowledgement: the lease ends and the
 * question comes again, at most three times and never after its time. The permission is checked again here. An authorized question can
 * wait for hours, so the agent gets the time to answer from now on.
 */
export async function claimQuestion(idTo: number, settings: TalkSettings): Promise<Delivery | null> {
  return run(async (request) => {
    const taken = await request().input('to', sql.Int, idTo).input('lease', sql.Int, LEASE_SECONDS).input('attempts', sql.Int, MAX_ATTEMPTS).input('timeout', sql.Int, settings.timeoutSeconds).query(`
      WITH next AS (
        SELECT TOP (1) * FROM dbo.agent_talk_request WITH (UPDLOCK, READPAST, ROWLOCK)
        WHERE id_to = @to AND expires_at > SYSUTCDATETIME() AND attempts < @attempts AND (status = 'pending' OR (status = 'claimed' AND lease_until <= SYSUTCDATETIME()))
        ORDER BY id_request)
      UPDATE next SET status = 'claimed', attempts = attempts + 1, lease_token = LOWER(CONVERT(CHAR(36), NEWID())), lease_until = DATEADD(SECOND, @lease, SYSUTCDATETIME())
      OUTPUT inserted.id_request AS id, inserted.lease_token AS token, inserted.id_from, inserted.id_person, inserted.person_name, inserted.person_email, inserted.topic, inserted.company,
        inserted.question, inserted.route, ${iso('inserted.created_at')} AS at, ${iso('IIF(inserted.expires_at < DATEADD(SECOND, @timeout, SYSUTCDATETIME()), inserted.expires_at, DATEADD(SECOND, @timeout, SYSUTCDATETIME()))')} AS expires_at;`);
    const x = taken.recordset[0];
    if (!x) return null;
    const names = await request().input('from', sql.Int, x.id_from).input('to', sql.Int, idTo).input('person', sql.NVarChar(191), x.id_person).query<{ from: string; name: string; to: string; active: number }>(`
      SELECT f.code AS [from], f.display_name AS name, t.code AS [to], (SELECT COUNT(*) FROM dbo.[user] WHERE id = @person AND isActive = 1) AS active
      FROM dbo.agent f CROSS JOIN dbo.agent t WHERE f.id_agent = @from AND t.id_agent = @to AND f.is_active = 1;`);
    const { general, pair, now } = await permissionsOf(request, x.id_from, idTo);
    const route = routeOf(general, pair, x.topic, x.company, now, settings.openByDefault);
    const refused = refusedNow(x.route, x.topic, route) ? route : !names.recordset[0]?.active || !x.question ? 'person' : null;
    if (refused) {
      await finishQuestion(idTo, Number(x.id), x.token, { refused }, settings);
      return null;
    }
    const n = names.recordset[0];
    // Only a stored grant counts as opened by the pair. The default is not a decision of a person.
    const byPair = isExplicit(x.topic) && routeOf(general, pair, x.topic, x.company, now) === 'direct';
    // The permission of the pair can end before the time to answer.
    const end = byPair && pair?.endsAt && new Date(pair.endsAt) < new Date(x.expires_at) ? pair.endsAt : x.expires_at;
    return {
      id: Number(x.id), token: x.token, from: n.from, fromName: n.name, idFrom: x.id_from, to: n.to, person: { id: x.id_person, name: x.person_name, email: x.person_email },
      topic: x.topic, company: x.company, question: x.question, route: byPair ? 'pair' : x.route, at: x.at, expiresAt: end,
    };
  });
}

/** After this the question never comes again, so an agent that starts to work and dies does not work twice. The time to answer an authorized question starts here. */
export async function acknowledgeQuestion(idTo: number, id: number, token: string, settings: TalkSettings): Promise<boolean> {
  return run(async (request) => {
    const r = await request().input('to', sql.Int, idTo).input('id', sql.BigInt, id).input('token', sql.VarChar(36), token).input('timeout', sql.Int, settings.timeoutSeconds).query(`
      UPDATE dbo.agent_talk_request SET status = 'working', acked_at = COALESCE(acked_at, SYSUTCDATETIME()),
        expires_at = CASE WHEN route = 'card' AND status = 'claimed' THEN DATEADD(SECOND, @timeout, SYSUTCDATETIME()) ELSE expires_at END
      WHERE id_request = @id AND id_to = @to AND lease_token = @token AND expires_at > SYSUTCDATETIME()
        AND (status = 'working' OR (status = 'claimed' AND lease_until > SYSUTCDATETIME()));`);
    return r.rowsAffected[0] === 1;
  });
}

export type Outcome = { answer: string } | { refused: string } | { failed: true };

/** Why this question lost its permission while the agent worked, or null. The rule is the one of the delivery. */
async function lostPermission(request: Request, idTo: number, id: number, settings: TalkSettings): Promise<Route | null> {
  const r = await request().input('to', sql.Int, idTo).input('id', sql.BigInt, id).query<{ asker: number; topic: string; company: string | null; route: string }>(
    'SELECT id_from AS asker, topic, company, route FROM dbo.agent_talk_request WHERE id_request = @id AND id_to = @to;');
  const x = r.recordset[0];
  if (!x) return null;
  const { general, pair, now } = await permissionsOf(request, x.asker, idTo);
  const route = routeOf(general, pair, x.topic, x.company, now, settings.openByDefault);
  return refusedNow(x.route, x.topic, route) ? route : null;
}

/** A question of an older card that a person authorized stays authorized while the pair has a live permission. A card never opens an explicit topic. */
const refusedNow = (asked: string, topic: string, now: Route) => now === 'blocked' || (now !== 'direct' && (asked === 'direct' || isExplicit(topic)));

/** The same token again gives true: the agent did not receive the first confirmation. */
export async function finishQuestion(idTo: number, id: number, token: string, given: Outcome, settings: TalkSettings): Promise<boolean> {
  return run(async (request) => {
    const lost = 'answer' in given ? await lostPermission(request, idTo, id, settings) : null;
    const outcome: Outcome = lost ? { refused: lost } : given;
    const status = 'answer' in outcome ? 'answered' : 'refused' in outcome ? 'refused' : 'failed';
    const r = await request().input('to', sql.Int, idTo).input('id', sql.BigInt, id).input('token', sql.VarChar(36), token).input('status', sql.VarChar(10), status)
      .input('result', sql.VarChar(20), 'refused' in outcome ? storedCode(outcome.refused) : status === 'failed' ? 'error' : null)
      .input('answer', sql.NVarChar(sql.MAX), 'answer' in outcome ? outcome.answer : null).query<{ found: number }>(`
        UPDATE r SET status = @status, result = @result, answer = @answer, question = CASE WHEN @result = 'personal-data' THEN NULL ELSE question END, finished_at = SYSUTCDATETIME(), lease_until = NULL
        FROM dbo.agent_talk_request r
        WHERE r.id_request = @id AND r.id_to = @to AND r.lease_token = @token AND r.expires_at > SYSUTCDATETIME()
          AND (r.status = 'working' OR (r.status = 'claimed' AND @status <> 'answered'))
          AND (@status <> 'answered' OR NOT EXISTS (SELECT 1 FROM dbo.agent_talk_permission p WHERE p.id_from = r.id_from AND (p.id_to = r.id_to OR p.id_to IS NULL) AND p.is_blocked = 1));
        SELECT COUNT(*) AS found FROM dbo.agent_talk_request WHERE id_request = @id AND id_to = @to AND lease_token = @token AND status IN ('answered', 'refused', 'failed');`);
    return r.recordset[0].found === 1;
  });
}

export interface LateResult extends TalkResult {
  to: string;
  topic: string;
  idConversation: number;
  idMessage: number;
}

/** What the server needs to check the person again. It never leaves the server. */
export interface LatePerson {
  person: { id: string; email: string; active: boolean };
  idTo: number;
  company: string | null;
}

/** Results of the questions that waited for a card. They come until the agent confirms that it told the person. */
export async function lateResults(idFrom: number): Promise<Array<LateResult & LatePerson>> {
  return run(async (request) => {
    const r = await request().input('from', sql.Int, idFrom).query(`
      SELECT TOP (10) ${RESULT}, t.display_name AS [to], r.topic, r.id_conversation AS idConversation, r.id_message AS idMessage, r.id_to, r.company, r.id_person, r.person_email,
        (SELECT COUNT(*) FROM dbo.[user] u WHERE u.id = r.id_person AND u.isActive = 1) AS active
      FROM dbo.agent_talk_request r JOIN dbo.agent t ON t.id_agent = r.id_to
      WHERE r.id_from = @from AND r.route = 'card' AND r.told_at IS NULL AND (r.status IN ${CLOSED_STATES} OR ${OVERDUE}) AND r.text_until > SYSUTCDATETIME()
      ORDER BY r.id_request;`);
    return r.recordset.map((x) => ({ ...toResult(x), to: x.to, topic: x.topic, idConversation: x.idConversation, idMessage: x.idMessage,
      person: { id: x.id_person, email: x.person_email, active: x.active === 1 }, idTo: x.id_to, company: x.company }));
  });
}

export async function markTold(idFrom: number, id: number): Promise<boolean> {
  return run(async (request) => {
    const r = await request().input('from', sql.Int, idFrom).input('id', sql.BigInt, id).query(`
      UPDATE r SET told_at = COALESCE(told_at, SYSUTCDATETIME()) FROM dbo.agent_talk_request r
      WHERE r.id_request = @id AND r.id_from = @from AND (r.status IN ${CLOSED_STATES} OR ${OVERDUE});`);
    return r.rowsAffected[0] === 1;
  });
}

export interface TalkCard {
  id: number;
  from: string;
  fromName: string;
  to: string;
  toName: string;
  topic: string;
  company: string | null;
  expiresAt: string;
  questions: Array<{ id: number; text: string; person: string; at: string }>;
  /** Whether an administrator already opened this pair, so the person can add this topic to it. */
  canAlways: boolean;
  /** The decision must bring it back: it covers only the questions that the person saw. */
  hash: string;
}

async function questionsOf(request: Request, idCard: number) {
  const r = await request().input('card', sql.BigInt, idCard).query(`
    SELECT r.id_request AS id, r.question AS text, r.question_hash AS hash, r.person_name AS person, ${iso('r.created_at')} AS at
    FROM dbo.agent_talk_request r WHERE r.id_card = @card AND r.status = 'waiting' AND r.expires_at > SYSUTCDATETIME() ORDER BY r.id_request;`);
  return r.recordset.map((q) => ({ id: Number(q.id), text: q.text ?? '', hash: q.hash as string, person: q.person as string, at: q.at as string }));
}

/** The open cards of the agents that this person answers for. */
export async function cardsOf(email: string): Promise<TalkCard[]> {
  return run(async (request) => {
    const r = await request().input('email', sql.NVarChar(255), email.trim().toLowerCase()).query(`
      SELECT TOP (50) c.id_card AS id, f.code AS [from], f.display_name AS fromName, t.code AS [to], t.display_name AS toName, c.topic, c.company, ${iso('c.expires_at')} AS expiresAt,
        CASE WHEN EXISTS (SELECT 1 FROM dbo.agent_talk_permission a WHERE a.id_from = c.id_from AND a.id_to = c.id_to AND a.is_blocked = 0 AND (a.ends_at IS NULL OR a.ends_at > SYSUTCDATETIME()))
          THEN 1 ELSE 0 END AS canAlways
      FROM dbo.agent_talk_card c JOIN dbo.agent f ON f.id_agent = c.id_from JOIN dbo.agent t ON t.id_agent = c.id_to
      JOIN dbo.agent_profile p ON p.id_agent = c.id_to
      WHERE LOWER(LTRIM(RTRIM(p.owner_email))) = @email AND c.status = 'open' AND c.expires_at > SYSUTCDATETIME() ORDER BY c.id_card;`);
    const cards: TalkCard[] = [];
    for (const c of r.recordset) {
      const questions = await questionsOf(request, c.id);
      if (questions.length === 0) continue;
      cards.push({
        id: Number(c.id), from: c.from, fromName: c.fromName, to: c.to, toName: c.toName, topic: c.topic, company: c.company, expiresAt: c.expiresAt, canAlways: c.canAlways === 1,
        questions: questions.map(({ id, text, person, at }) => ({ id, text, person, at })), hash: cardHash(Number(c.id), questions),
      });
    }
    return cards;
  });
}

/** One decision, once, by the person that answers for the agent, over exactly the questions that this person saw. */
export async function decideCard(email: string, idCard: number, hash: string, choice: Choice, settings: TalkSettings): Promise<void> {
  const actor = email.trim().toLowerCase();
  await inTransaction(async (request) => {
    const found = await request().input('card', sql.BigInt, idCard).query<{ id_from: number }>('SELECT id_from FROM dbo.agent_talk_card WHERE id_card = @card;');
    const missing = new TalkError('Esa autorización no existe o no le corresponde.', 404);
    if (!found.recordset[0]) throw missing;
    await lockAsker(request, found.recordset[0].id_from);
    const r = await request().input('card', sql.BigInt, idCard).query(`
      SELECT c.id_from, c.id_to, t.code AS to_code, c.topic, c.company, CASE WHEN c.status = 'open' AND c.expires_at > SYSUTCDATETIME() THEN 1 ELSE 0 END AS is_open, LOWER(LTRIM(RTRIM(p.owner_email))) AS owner
      FROM dbo.agent_talk_card c WITH (UPDLOCK) JOIN dbo.agent t ON t.id_agent = c.id_to LEFT JOIN dbo.agent_profile p ON p.id_agent = c.id_to WHERE c.id_card = @card;`);
    const card = r.recordset[0];
    if (card.owner !== actor) throw missing;
    if (!card.is_open) throw new TalkError('Esta autorización ya se decidió o venció.', 409);
    // eslint-disable-next-line security/detect-possible-timing-attacks -- a public digest of the text, not a secret
    if (cardHash(idCard, await questionsOf(request, idCard)) !== hash) throw new TalkError('Llegaron más preguntas. Revíselas y decida de nuevo.', 409);
    const { general, pair, now } = await permissionsOf(request, card.id_from, card.id_to);
    const closed = settings.protectedAgents.includes(String(card.to_code).toLowerCase());
    if (choice !== 'no' && (closed || refusedNow('card', card.topic, routeOf(general, pair, card.topic, card.company, now, settings.openByDefault)))) throw new TalkError('Un administrador bloqueó estas preguntas o el permiso terminó.', 409);
    if (choice === 'always') {
      if (!canAlways(pair, now)) throw new TalkError('Solo un administrador puede permitir siempre las preguntas de este agente. Puede responder esta vez.', 409);
      await writePermission(request, card.id_from, card.id_to, withTopic(pair, card.topic, card.company), actor, idCard);
    }
    await request().input('card', sql.BigInt, idCard).input('choice', sql.VarChar(10), choice).input('actor', sql.NVarChar(255), actor).input('timeout', sql.Int, settings.timeoutSeconds).query(`
      UPDATE dbo.agent_talk_card SET status = @choice, decided_by = @actor, decided_at = SYSUTCDATETIME() WHERE id_card = @card;
      UPDATE dbo.agent_talk_request SET status = CASE WHEN @choice = 'no' THEN 'refused' ELSE 'pending' END, result = CASE WHEN @choice = 'no' THEN 'operator-no' END,
        finished_at = CASE WHEN @choice = 'no' THEN SYSUTCDATETIME() END,
        -- An authorized question stays until the end of its card, so a stopped agent can still get it.
        expires_at = IIF(expires_at > DATEADD(SECOND, @timeout, SYSUTCDATETIME()), expires_at, DATEADD(SECOND, @timeout, SYSUTCDATETIME()))
      WHERE id_card = @card AND status = 'waiting' AND expires_at > SYSUTCDATETIME();`);
  });
}

export async function writePermission(request: Request, idFrom: number, idTo: number | null, next: Omit<Permission, 'idTo'>, actor: string, idCard: number | null, seen?: { permission: unknown }): Promise<void> {
  const base = () => request().input('from', sql.Int, idFrom).input('to', sql.Int, idTo).input('actor', sql.NVarChar(255), actor.slice(0, 255));
  const same = 'id_from = @from AND (id_to = @to OR (id_to IS NULL AND @to IS NULL))';
  const old = await base().query<PermissionRow>(`SELECT id_to, is_blocked, all_topics, topics_json, max_per_day, ${iso('ends_at')} AS ends_at FROM dbo.agent_talk_permission WHERE ${same};`);
  if (seen && !isSamePermission(old.recordset[0] ? toPermission(old.recordset[0]) : null, seen.permission)) {
    throw new TalkError('Otra persona cambió este permiso. Recargue la página para ver los cambios.', 409);
  }
  await base().input('blocked', sql.Bit, next.blocked).input('all', sql.Bit, next.allTopics).input('topics', sql.NVarChar(2000), JSON.stringify(next.topics)).input('limit', sql.Int, next.maxPerDay)
    .input('ends', sql.VarChar(23), next.endsAt?.slice(0, 23) ?? null).input('card', sql.BigInt, idCard)
    .input('before', sql.NVarChar(3000), old.recordset[0] ? JSON.stringify(toPermission(old.recordset[0])) : null).input('after', sql.NVarChar(3000), JSON.stringify(next)).query(`
      UPDATE dbo.agent_talk_permission SET is_blocked = @blocked, all_topics = @all, topics_json = @topics, max_per_day = @limit, ends_at = CONVERT(datetime2(3), @ends, 126), changed_by = @actor,
        changed_at = SYSUTCDATETIME() WHERE ${same};
      IF @@ROWCOUNT = 0
        INSERT INTO dbo.agent_talk_permission (id_from, id_to, is_blocked, all_topics, topics_json, max_per_day, ends_at, changed_by)
        VALUES (@from, @to, @blocked, @all, @topics, @limit, CONVERT(datetime2(3), @ends, 126), @actor);
      INSERT INTO dbo.agent_talk_log (id_from, id_to, before_json, after_json, id_card, changed_by) VALUES (@from, @to, @before, @after, @card, @actor);`);
}

/** Everything that changes a line takes this lock first, so the chart and the list of permissions never write over each other. */
export const CHART_LOCK = 'chart';

/** `seen`: the permission that the person had on the screen, or null. The locks are already taken when it is compared. */
export async function savePermission(input: PermissionInput, seen: unknown, actor: string): Promise<void> {
  await inTransaction(async (request) => {
    await lockTalks(request, CHART_LOCK);
    const r = await request().input('from', sql.NVarChar(60), input.from).input('to', sql.NVarChar(60), input.to)
      .query<{ id: number; code: string }>('SELECT id_agent AS id, code FROM dbo.agent WHERE is_active = 1 AND code IN (@from, @to);');
    const id = (code: string) => r.recordset.find((a) => a.code === code)?.id;
    const from = id(input.from);
    const to = input.to === null ? null : id(input.to);
    if (from === undefined || to === undefined) throw new TalkError('Ese agente no está activo.', 404);
    await lockAsker(request, from);
    await writePermission(request, from, to, input, actor, null, { permission: seen });
  });
}

/** Permissions with their last use. `today` counts what uses the daily limit, so not the refused tries. The row of every agent only blocks, so without a block there is nothing to show. */
export async function listPermissions() {
  return run(async (request) => {
    const r = await request().query(`
      SELECT f.code AS [from], f.display_name AS fromName, t.code AS [to], t.display_name AS toName, p.id_to, p.is_blocked, p.all_topics, p.topics_json, p.max_per_day,
        ${iso('p.ends_at')} AS ends_at, p.changed_by AS changedBy, ${iso('p.changed_at')} AS changedAt,
        (SELECT ${iso('MAX(r.created_at)')} FROM dbo.agent_talk_request r WHERE r.id_from = p.id_from AND (p.id_to IS NULL OR r.id_to = p.id_to)) AS lastUse,
        (SELECT COUNT(*) FROM dbo.agent_talk_request r WHERE r.id_from = p.id_from AND (p.id_to IS NULL OR r.id_to = p.id_to) AND r.created_at >= ${TODAY} AND NOT ${REFUSED_TRY}) AS today
      FROM dbo.agent_talk_permission p JOIN dbo.agent f ON f.id_agent = p.id_from LEFT JOIN dbo.agent t ON t.id_agent = p.id_to
      WHERE p.id_to IS NOT NULL OR p.is_blocked = 1 ORDER BY f.display_name, t.display_name;`);
    return r.recordset.map((x) => {
      const { idTo: _omit, ...permission } = toPermission(x);
      return { from: x.from as string, fromName: x.fromName as string, to: x.to as string | null, toName: x.toName as string | null, ...permission, changedBy: x.changedBy as string, changedAt: x.changedAt as string, lastUse: x.lastUse as string | null, today: x.today as number };
    });
  });
}

/** The stored permissions of an agent. `withDefaults` adds what is open without a row. */
export async function permissionsFrom(idFrom: number): Promise<Array<Permission & { to: string | null }>> {
  return run(async (request) => {
    const r = await request().input('from', sql.Int, idFrom).query(`
      SELECT p.id_to, t.code AS [to], p.is_blocked, p.all_topics, p.topics_json, p.max_per_day, ${iso('p.ends_at')} AS ends_at
      FROM dbo.agent_talk_permission p LEFT JOIN dbo.agent t ON t.id_agent = p.id_to WHERE p.id_from = @from;`);
    return r.recordset.filter((x) => x.id_to !== null || generalFor(toPermission(x)))
      .map((x) => ({ ...toPermission(x), to: x.to as string | null }));
  });
}

export interface TalkAgent { code: string; name: string }

/** `byDefault`: this pair has what is open by default, without a stored row or with one for every topic. So the list of topics of an agent says the same as the server decides. */
export function withDefaults(permissions: Array<Permission & { to: string | null }>, agents: Array<{ id: number; code: string }>): Array<Permission & { to: string | null; byDefault?: true }> {
  const open = agents.filter((a) => !permissions.some((p) => p.idTo === a.id));
  const same = permissions.map((p) => (isUnlimited(p) && p.idTo !== null ? { ...p, topics: defaultPermission(p.idTo).topics, byDefault: true as const } : p));
  return [...same, ...open.map((a) => ({ ...defaultPermission(a.id), to: a.code, byDefault: true as const }))];
}

/**
 * The codes that an agent needs: the ones that it may ask and the ones that receive its reports. An agent to ask already uses this function
 * and is never a protected one. A report waits for its reader, so its destination is listed also before its first connection.
 */
export async function agentsFor(idFrom: number, permissions: Permission[], settings: TalkSettings): Promise<{ agents: Array<TalkAgent & { id: number; connected: boolean }>; reportTo: TalkAgent[] }> {
  return run(async (request) => {
    const r = await request().input('from', sql.Int, idFrom).query<{ id: number; code: string; name: string; sender: string; known: number; connected: number; now: string }>(`
      SELECT t.id_agent AS id, t.code, t.display_name AS name, (SELECT code FROM dbo.agent WHERE id_agent = @from) AS sender, ${iso('SYSUTCDATETIME()')} AS now,
        CASE WHEN p.id_agent IS NULL THEN 0 ELSE 1 END AS known,
        CASE WHEN p.last_poll_at > DATEADD(SECOND, -${PRESENT_SECONDS}, SYSUTCDATETIME())
          OR EXISTS (SELECT 1 FROM dbo.agent_talk_request WHERE id_to = t.id_agent AND ${IN_WORK}) THEN 1 ELSE 0 END AS connected
      FROM dbo.agent t LEFT JOIN dbo.agent_talk_presence p ON p.id_agent = t.id_agent
      WHERE t.is_active = 1 AND t.id_agent <> @from ORDER BY t.code;`);
    const all = r.recordset.map((x) => ({ ...x, key: x.code.toLowerCase() }));
    return {
      agents: all.filter((x) => x.known === 1 && !settings.protectedAgents.includes(x.key) && mayAsk(permissions, x.id, new Date(x.now), settings.openByDefault))
        .map(({ id, code, name, connected }) => ({ id, code, name, connected: connected === 1 })),
      reportTo: all.filter((x) => reportersFor(settings, x.sender, x.key).length > 0).map(({ code, name }) => ({ code, name })),
    };
  });
}

/** The start of the texts in a list. The complete ones come with `readTexts`. */
export interface Excerpt { text: string; answer: string | null }
export const EXCERPT_LENGTH = 200;
/** One line of text. The query reads one character more, to know that there is more text. */
export function excerptOf(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  // The cut can leave half of a character that uses two units.
  return text.length > EXCERPT_LENGTH ? `${line.slice(0, EXCERPT_LENGTH - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…` : line;
}

/** The audit, without texts. */
export async function listQuestions(before: number | null, take = 50) {
  return run(async (request) => {
    await closeExpired(request);
    const r = await request().input('before', sql.BigInt, before).input('take', sql.Int, take).query(`
      SELECT TOP (@take) r.id_request AS id, f.code AS [from], f.display_name AS fromName, t.code AS [to], t.display_name AS toName, r.person_name AS person, r.topic, r.company, r.status, r.result, r.route,
        ${iso('r.created_at')} AS at, DATEDIFF(SECOND, COALESCE(r.acked_at, r.created_at), r.finished_at) AS seconds, c.status AS decision, c.decided_by AS decidedBy, ${iso('c.decided_at')} AS decidedAt
      FROM dbo.agent_talk_request r JOIN dbo.agent f ON f.id_agent = r.id_from JOIN dbo.agent t ON t.id_agent = r.id_to LEFT JOIN dbo.agent_talk_card c ON c.id_card = r.id_card
      WHERE @before IS NULL OR r.id_request < @before ORDER BY r.id_request DESC;`);
    return r.recordset.map((x) => ({ ...x, id: Number(x.id), result: readCode(x.result) }));
  });
}

/** The reading is recorded in the same transaction. If the record fails, the texts do not come out. */
export async function readTexts(id: number, reader: string): Promise<{ question: string | null; answer: string | null; textUntil: string } | null> {
  return inTransaction(async (request) => {
    const r = await request().input('id', sql.BigInt, id).input('reader', sql.NVarChar(255), reader).query<{ question: string | null; answer: string | null; textUntil: string }>(`
      INSERT INTO dbo.agent_talk_text_access (id_request, read_by) SELECT id_request, @reader FROM dbo.agent_talk_request WHERE id_request = @id;
      SELECT CASE WHEN text_until > SYSUTCDATETIME() THEN question END AS question, CASE WHEN text_until > SYSUTCDATETIME() THEN answer END AS answer, ${iso('text_until')} AS textUntil
      FROM dbo.agent_talk_request WHERE id_request = @id;`);
    return r.recordset[0] ?? null;
  });
}

/**
 * The start of the texts of a page of the list. Each reader has one record for each question, and one more when an answer came after it:
 * a list that loads again adds no rows. The record is in the same transaction. If it fails, the texts do not come out.
 */
export async function readExcerpts(ids: number[], reader: string): Promise<Map<number, Excerpt>> {
  if (ids.length === 0) return new Map();
  return inTransaction(async (request) => {
    const r = await request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)).input('reader', sql.NVarChar(255), reader).input('length', sql.Int, EXCERPT_LENGTH + 1)
      .query<{ id: number | string; question: string; answer: string | null }>(`
      DECLARE @page TABLE (id_request BIGINT NOT NULL PRIMARY KEY, question NVARCHAR(400) NOT NULL, answer NVARCHAR(400) NULL, finished_at DATETIME2(3) NULL);
      INSERT INTO @page (id_request, question, answer, finished_at)
      SELECT r.id_request, LEFT(r.question, @length), LEFT(r.answer, @length), r.finished_at FROM dbo.agent_talk_request r
      WHERE r.id_request IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids)) AND r.question IS NOT NULL AND r.text_until > SYSUTCDATETIME();
      INSERT INTO dbo.agent_talk_text_access (id_request, read_by) SELECT p.id_request, @reader FROM @page p
      WHERE NOT EXISTS (SELECT 1 FROM dbo.agent_talk_text_access x WITH (UPDLOCK, HOLDLOCK) WHERE x.id_request = p.id_request AND x.read_by = @reader AND (p.answer IS NULL OR x.read_at >= p.finished_at));
      SELECT id_request AS id, question, answer FROM @page;`);
    return new Map(r.recordset.map((x) => [Number(x.id), { text: excerptOf(x.question), answer: x.answer ? excerptOf(x.answer) : null }]));
  });
}
