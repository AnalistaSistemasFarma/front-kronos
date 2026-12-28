/**
 * DIRECT CHAT of the person who writes a project turn: one implementation for the two places that
 * deliver it to an agent inside a project thread.
 *   - mcp/src/tools/directChat.ts: direct_chat_search and direct_chat_read;
 *   - lib/chat/direct-chat.ts (web app): the short digest in the context of the thread bridge.
 * This file imports nothing, so both packages can compile it. Each caller passes its own `sql` tag
 * (Prisma.sql) and its own query function.
 *
 * WHO IS THE PERSON: never an argument of the model. It is the author of the message that the agent
 * is answering NOW, and the server checks it:
 *   - the message is in that conversation, a person wrote it and it is recent;
 *   - it is an open PROJECT conversation, the agent of the key is designated in the project and the
 *     author is an active member (direct, group and people conversations are refused);
 *   - the agent has NOT confirmed the message yet. The bridge confirms when the turn ends, so an old
 *     message id (for example one read from the thread history) is refused;
 *   - no earlier message by ANOTHER author is waiting for this agent in the conversation. The bridge
 *     serves the authors in order, so the id of a second member is refused in the turn of the first.
 * Every refusal has the same text: it does not say whether a message or a chat exists.
 *
 * WHAT IS RETURNED: only the open DIRECT conversation between that person and this agent.
 */

export type SqlTag<Q> = (strings: readonly string[], ...values: unknown[]) => Q;

export interface DirectChatDb<Q> {
  sql: SqlTag<Q>;
  query<T>(query: Q): Promise<T[]>;
}

export const DIRECT_CHAT_REFUSAL =
  'No autorizado: use el conversation_id y el message_id EXACTOS de la referencia de SynerLink de este turno. Solo sirve mientras responde ese mensaje, dentro de un proyecto.';

export const TURN_MAX_HOURS = 6;
/** Messages that a search looks at in one call, newest first. */
export const SEARCH_WINDOW = 2000;
export const SEARCH_MAX_RESULTS = 20;
export const SEARCH_MAX_TERMS = 6;
export const SEARCH_MAX_CHARS = 200;
export const SNIPPET_CHARS = 400;
export const READ_MAX_MESSAGES = 30;
export const READ_MAX_CHARS_MESSAGE = 3000;
export const READ_MAX_CHARS = 20_000;
export const DIGEST_DAYS = 14;
export const DIGEST_MAX_MESSAGES = 12;
export const DIGEST_MAX_CHARS_MESSAGE = 280;
export const DIGEST_MAX_CHARS = 3000;

export interface TurnRow {
  kind: string;
  archived: boolean | number;
  role: string;
  id_user: string | null;
  recent: number;
  pending: number;
  designated: number;
  member: number;
  earlier_other: number;
  name: string | null;
  active: boolean | number | null;
  user_role: string | null;
}

export interface Writer {
  idUser: string;
  name: string;
}

const yes = (value: unknown): boolean => value === true || Number(value) === 1;

/** PURE: why the message does not prove who writes this turn (for the server log), or null. */
export function turnRefusalReason(row: TurnRow | undefined): string | null {
  if (!row) return 'message not found in the conversation';
  if (row.kind !== 'project') return `conversation of kind ${row.kind}`;
  if (yes(row.archived)) return 'archived conversation';
  if (row.role !== 'user' || !row.id_user) return 'not written by a person';
  if (!yes(row.recent)) return 'old message';
  if (!yes(row.pending)) return 'message already confirmed, or not for this agent';
  if (!yes(row.designated)) return 'agent not designated in an active project';
  if (!yes(row.member)) return 'author is not a member of the project';
  if (yes(row.earlier_other)) return 'an earlier message of another author is waiting';
  if (!yes(row.active) || row.user_role === 'supplier') return 'inactive author';
  return null;
}

const validId = (value: number): boolean => Number.isInteger(value) && value > 0 && value <= 2_147_483_647;

/** The person of the turn, or the reason of the refusal. */
export async function resolveWriter<Q>(
  db: DirectChatDb<Q>,
  turn: { idAgent: number; idConversation: number; idMessage: number }
): Promise<{ writer: Writer; reason: null } | { writer: null; reason: string }> {
  if (!validId(turn.idAgent) || !validId(turn.idConversation) || !validId(turn.idMessage)) return { writer: null, reason: 'invalid ids' };
  const { idAgent, idConversation, idMessage } = turn;
  const rows = await db.query<TurnRow>(db.sql`
    SELECT TOP 1 c.kind, c.archived, m.role, m.id_user_author AS id_user,
      CASE WHEN m.created_at > DATEADD(HOUR, ${-TURN_MAX_HOURS}, SYSUTCDATETIME()) THEN 1 ELSE 0 END AS recent,
      CASE WHEN (c.id_agent = ${idAgent} AND m.delivered_at IS NULL)
             OR EXISTS (SELECT 1 FROM chat_message_delivery d WHERE d.id_message = m.id AND d.id_agent = ${idAgent} AND d.delivered_at IS NULL)
           THEN 1 ELSE 0 END AS pending,
      CASE WHEN EXISTS (SELECT 1 FROM chat_project_agent pa INNER JOIN chat_project p ON p.id_project = pa.id_project
                         WHERE pa.id_project = c.id_project AND pa.id_agent = ${idAgent} AND p.archived = 0) THEN 1 ELSE 0 END AS designated,
      CASE WHEN EXISTS (SELECT 1 FROM chat_project_member pm WHERE pm.id_project = c.id_project AND pm.id_user = m.id_user_author) THEN 1 ELSE 0 END AS member,
      CASE WHEN EXISTS (
             SELECT 1 FROM chat_message e
              WHERE e.id_conversation = c.id AND e.id < m.id
                AND e.created_at > DATEADD(HOUR, ${-TURN_MAX_HOURS}, SYSUTCDATETIME())
                AND ((c.id_agent = ${idAgent} AND e.role = 'user' AND e.delivered_at IS NULL)
                     OR EXISTS (SELECT 1 FROM chat_message_delivery ed WHERE ed.id_message = e.id AND ed.id_agent = ${idAgent} AND ed.delivered_at IS NULL))
                AND (e.id_user_author IS NULL OR e.id_user_author <> m.id_user_author)
           ) THEN 1 ELSE 0 END AS earlier_other,
      u.name, u.isActive AS active, u.role AS user_role
    FROM chat_message m
    INNER JOIN chat_conversation c ON c.id = m.id_conversation
    LEFT JOIN [user] u ON u.id = m.id_user_author
    WHERE m.id = ${idMessage} AND m.id_conversation = ${idConversation}
  `);
  const row = rows[0];
  const reason = turnRefusalReason(row);
  if (reason !== null) return { writer: null, reason };
  return { writer: { idUser: row!.id_user!, name: row!.name?.trim() || 'la persona' }, reason: null };
}

/** The open direct conversation between this person and this agent, or null. */
export async function directConversationOf<Q>(db: DirectChatDb<Q>, idAgent: number, idUser: string): Promise<number | null> {
  const rows = await db.query<{ id: number }>(db.sql`
    SELECT TOP 1 c.id FROM chat_conversation c
     WHERE c.id_agent = ${idAgent} AND c.kind = 'direct' AND c.id_user = ${idUser} AND c.archived = 0
     ORDER BY c.last_message_at DESC, c.id DESC
  `);
  return rows[0] ? Number(rows[0].id) : null;
}

/* ───────────────────────────── Text: secrets and size ───────────────────────────── */

const HIDDEN = '[dato reservado]';
/** Text that must never leave the direct chat, not even for the same person. */
const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[^-]*(?:-----END [A-Z ]{0,30}PRIVATE KEY-----)?/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}/gi,
];
/** "password: x", "la clave es x", "API_KEY=x": the label stays and the value goes. */
const LABELLED_SECRET = /(password|passwd|pwd|contraseña|contrasena|clave|secret|api[_-]?key|token|pin)(["'`*]{0,3}\s{0,3}(?:=|:|\bes\b)\s{0,3}["'`*]{0,3})([^\s"'`*]{4,})/gi;

export function hideSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, HIDDEN);
  return out.replace(LABELLED_SECRET, (_all, label: string, link: string) => `${label}${link}${HIDDEN}`);
}

export function cutText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max).trimEnd()}… [recortado]` : text;
}

export interface MessageRow {
  id: number;
  role: string;
  body: string | null;
  created_at: Date | string;
}

export interface DirectMessage {
  id: number;
  date: string;
  from: 'persona' | 'usted';
  text: string;
}

function shape(row: MessageRow, max: number): DirectMessage {
  return {
    id: Number(row.id),
    date: new Date(row.created_at).toISOString(),
    from: row.role === 'agent' ? 'usted' : 'persona',
    text: cutText(hideSecrets(String(row.body ?? '').trim()) || '(sin texto)', max),
  };
}

/** Newest messages (rows newest first) that fit in the limits, returned oldest first. */
export function fitMessages(rows: readonly MessageRow[], limits: { messages: number; charsMessage: number; chars: number }): DirectMessage[] {
  const out: DirectMessage[] = [];
  let used = 0;
  for (const row of rows.slice(0, limits.messages)) {
    const message = shape(row, limits.charsMessage);
    if (out.length > 0 && used + message.text.length > limits.chars) break;
    used += message.text.length;
    out.unshift(message);
  }
  return out;
}

/* ───────────────────────────── Digest, read and search ───────────────────────────── */

export interface DirectChatDigest {
  person: string;
  messages: DirectMessage[];
  /** Newest message of the direct chat: the bridge sends it back as `since` in the next turn. */
  lastId: number;
}

/** Short digest of the recent direct chat; only what is newer than `since` when the session already has the rest. */
export async function directChatDigest<Q>(db: DirectChatDb<Q>, turn: { idAgent: number; writer: Writer; since?: number }): Promise<DirectChatDigest | null> {
  const idDirect = await directConversationOf(db, turn.idAgent, turn.writer.idUser);
  if (idDirect === null) return null;
  const since = turn.since !== undefined && validId(turn.since) ? turn.since : 0;
  const rows = await db.query<MessageRow>(db.sql`
    SELECT TOP (${DIGEST_MAX_MESSAGES}) m.id, m.role, LEFT(m.body, 4000) AS body, m.created_at
      FROM chat_message m
     WHERE m.id_conversation = ${idDirect} AND m.id > ${since} AND m.role IN ('user', 'agent')
       AND m.created_at > DATEADD(DAY, ${-DIGEST_DAYS}, SYSUTCDATETIME())
     ORDER BY m.id DESC
  `);
  return {
    person: turn.writer.name,
    messages: fitMessages(rows, { messages: DIGEST_MAX_MESSAGES, charsMessage: DIGEST_MAX_CHARS_MESSAGE, chars: DIGEST_MAX_CHARS }),
    lastId: rows[0] ? Number(rows[0].id) : since,
  };
}

const clamp = (value: number | undefined, fallback: number, max: number): number =>
  Math.max(1, Math.min(max, Math.floor(Number.isFinite(value) ? (value as number) : fallback)));

const newestId = 2_147_483_647;

/** A page of the direct chat, the newest messages before `beforeId`. */
export async function readDirectChat<Q>(
  db: DirectChatDb<Q>,
  idDirect: number,
  options: { limit?: number; beforeId?: number }
): Promise<{ messages: DirectMessage[]; nextBeforeId: number | null }> {
  const limit = clamp(options.limit, 20, READ_MAX_MESSAGES);
  const rows = await db.query<MessageRow>(db.sql`
    SELECT TOP (${limit + 1}) m.id, m.role, LEFT(m.body, ${READ_MAX_CHARS_MESSAGE * 2}) AS body, m.created_at
      FROM chat_message m
     WHERE m.id_conversation = ${idDirect} AND m.id < ${options.beforeId ?? newestId} AND m.role IN ('user', 'agent')
     ORDER BY m.id DESC
  `);
  const messages = fitMessages(rows, { messages: limit, charsMessage: READ_MAX_CHARS_MESSAGE, chars: READ_MAX_CHARS });
  return { messages, nextBeforeId: rows.length > messages.length && messages[0] ? messages[0].id : null };
}

/** Words of a search, without LIKE wildcards of the caller. */
export function searchTerms(text: string): string[] {
  const words = text.slice(0, SEARCH_MAX_CHARS).split(/\s+/).filter((word) => word.length >= 2);
  return [...new Set(words)].slice(0, SEARCH_MAX_TERMS);
}

export const likePattern = (term: string): string => `%${term.replace(/[\\%_[]/g, (c) => `\\${c}`)}%`;

const plain = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Piece of the text around the first term. */
export function snippet(text: string, terms: readonly string[]): string {
  if (text.length <= SNIPPET_CHARS) return text;
  const flat = plain(text);
  const found = terms.map((term) => flat.indexOf(plain(term))).filter((i) => i >= 0);
  const start = Math.max(0, (found.length ? Math.min(...found) : 0) - 120);
  const end = start + SNIPPET_CHARS;
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

/**
 * Messages with ALL the words. It looks at the last SEARCH_WINDOW messages before `beforeId` (index
 * id_conversation + id), so the cost has a limit; `nextBeforeId` continues further back.
 */
export async function searchDirectChat<Q>(
  db: DirectChatDb<Q>,
  idDirect: number,
  options: { text: string; limit?: number; beforeId?: number }
): Promise<{ messages: DirectMessage[]; nextBeforeId: number | null }> {
  const terms = searchTerms(options.text);
  if (terms.length === 0) return { messages: [], nextBeforeId: null };
  const limit = clamp(options.limit, 10, SEARCH_MAX_RESULTS);
  const before = options.beforeId ?? newestId;
  // Always SEARCH_MAX_TERMS conditions: one query text, one plan. A repeated word changes nothing.
  const like = (i: number): string => likePattern(terms[i] ?? terms[0]!);
  const rows = await db.query<MessageRow & { window_first: number; window_size: number }>(db.sql`
    SELECT TOP (${limit + 1}) w.id, w.role, w.body, w.created_at, w.window_first, w.window_size
      FROM (
        SELECT x.id, x.role, x.body, x.created_at, MIN(x.id) OVER () AS window_first, COUNT(*) OVER () AS window_size
          FROM (SELECT TOP (${SEARCH_WINDOW}) m.id, m.role, m.body, m.created_at
                  FROM chat_message m
                 WHERE m.id_conversation = ${idDirect} AND m.id < ${before} AND m.role IN ('user', 'agent')
                 ORDER BY m.id DESC) x
      ) w
     WHERE w.body COLLATE Latin1_General_CI_AI LIKE ${like(0)} ESCAPE '\\' AND w.body COLLATE Latin1_General_CI_AI LIKE ${like(1)} ESCAPE '\\'
       AND w.body COLLATE Latin1_General_CI_AI LIKE ${like(2)} ESCAPE '\\' AND w.body COLLATE Latin1_General_CI_AI LIKE ${like(3)} ESCAPE '\\'
       AND w.body COLLATE Latin1_General_CI_AI LIKE ${like(4)} ESCAPE '\\' AND w.body COLLATE Latin1_General_CI_AI LIKE ${like(5)} ESCAPE '\\'
     ORDER BY w.id DESC
  `);
  const page = rows.slice(0, limit);
  const messages = page
    .map((row) => ({ ...shape(row, Number.MAX_SAFE_INTEGER) }))
    .map((message) => ({ ...message, text: snippet(message.text, terms) }))
    .reverse();
  if (rows.length > limit) return { messages, nextBeforeId: messages[0]!.id };
  if (rows[0]) return { messages, nextBeforeId: Number(rows[0].window_size) >= SEARCH_WINDOW ? Number(rows[0].window_first) : null };
  // No match in this window: continue only when an older window exists.
  const older = await db.query<{ id: number }>(db.sql`
    SELECT MIN(x.id) AS id FROM (
      SELECT TOP (${SEARCH_WINDOW}) m.id FROM chat_message m
       WHERE m.id_conversation = ${idDirect} AND m.id < ${before} AND m.role IN ('user', 'agent')
       ORDER BY m.id DESC) x
    HAVING COUNT(*) >= ${SEARCH_WINDOW}
  `);
  return { messages, nextBeforeId: older[0]?.id ? Number(older[0].id) : null };
}
