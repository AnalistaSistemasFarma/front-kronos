import 'server-only';
import { sql, withMssqlPool } from '../mssqlPool';
import {
  MAX_ACTIVE_MEMORY, memoryLine, personHasLastWord, sameMemory, type MemoryInput, type MemoryItem, type MemoryKind, type MemoryOperation, type MemoryStatus,
} from './project-memory-rules';

/** Memory of a project in the database. Each change and its history line go in one transaction. */

export class MemoryError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function installed(pool: sql.ConnectionPool): Promise<boolean> {
  return Boolean((await pool.request().query<{ id: number | null }>("SELECT OBJECT_ID(N'dbo.chat_project_memory', N'U') AS id")).recordset[0]?.id);
}

const SELECT = `
  SELECT m.id_memory, m.kind, m.body, m.responsible, CONVERT(char(10), m.item_date, 23) AS item_date, m.status, m.replaced_by, m.id_conversation, c.title, m.id_message,
         COALESCE(a.display_name, LTRIM(RTRIM(u.name)), m.created_by) AS author, m.id_agent, COALESCE(LTRIM(RTRIM(w.name)), m.updated_by) AS updated_by,
         CONVERT(varchar(23), m.updated_at, 126) + 'Z' AS updated_at
  FROM dbo.chat_project_memory m LEFT JOIN dbo.chat_conversation c ON c.id = m.id_conversation LEFT JOIN dbo.agent a ON a.id_agent = m.id_agent
    LEFT JOIN dbo.[user] u ON u.email = m.created_by LEFT JOIN dbo.[user] w ON w.email = m.updated_by
  WHERE m.id_project = @project`;

function toItem(r: Record<string, unknown>): MemoryItem {
  return {
    id: r.id_memory as number, kind: r.kind as MemoryKind, body: r.body as string, responsible: (r.responsible as string) ?? null, date: r.item_date as string,
    status: r.status as MemoryStatus, replacedBy: (r.replaced_by as number) ?? null, idConversation: (r.id_conversation as number) ?? null,
    conversationTitle: (r.title as string) ?? null, idMessage: (r.id_message as number) ?? null, author: String(r.author ?? ''), byAgent: r.id_agent !== null,
    updatedBy: (r.updated_by as string) ?? null, updatedAt: (r.updated_at as string) ?? null,
  };
}

/** `history`: also what is no longer valid. Without the table (an environment before the script) the memory is empty. */
export async function listProjectMemory(idProject: number, history = false): Promise<MemoryItem[]> {
  return withMssqlPool(async (pool) => {
    if (!(await installed(pool))) return [];
    const r = await pool.request().input('project', sql.Int, idProject)
      .query(`${SELECT} ${history ? '' : "AND m.status = 'active'"} ORDER BY m.item_date DESC, m.id_memory DESC OFFSET 0 ROWS FETCH NEXT 500 ROWS ONLY;`);
    return (r.recordset as Array<Record<string, unknown>>).map(toItem);
  });
}

export async function memoryHistory(idProject: number) {
  return withMssqlPool(async (pool) => {
    if (!(await installed(pool))) return [];
    const r = await pool.request().input('project', sql.Int, idProject).query(`
      SELECT TOP 60 l.id_log AS id, l.action, l.before_text AS [before], l.after_text AS [after], COALESCE(LTRIM(RTRIM(u.name)), l.changed_by) AS who, CONVERT(varchar(23), l.changed_at, 126) + 'Z' AS at
      FROM dbo.chat_project_memory_log l LEFT JOIN dbo.[user] u ON u.email = l.changed_by WHERE l.id_project = @project ORDER BY l.id_log DESC;`);
    return r.recordset as Array<{ id: number; action: string; before: string | null; after: string | null; who: string; at: string }>;
  });
}

type Run = () => sql.Request;

async function change<T>(work: (request: Run) => Promise<T>): Promise<T> {
  return withMssqlPool(async (pool) => {
    if (!(await installed(pool))) throw new MemoryError('La memoria de proyectos todavía no está instalada en este ambiente.', 503);
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const out = await work(() => new sql.Request(tx));
      await tx.commit();
      return out;
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      throw error;
    }
  });
}

const note = (request: Run, project: number, memory: number, action: string, before: string | null, after: string | null, who: string) =>
  request().input('project', sql.Int, project).input('memory', sql.Int, memory).input('action', sql.VarChar(12), action).input('before', sql.NVarChar(700), before?.slice(0, 700) ?? null)
    .input('after', sql.NVarChar(700), after?.slice(0, 700) ?? null).input('who', sql.NVarChar(320), who)
    .query('INSERT INTO dbo.chat_project_memory_log (id_project, id_memory, action, before_text, after_text, changed_by) VALUES (@project, @memory, @action, @before, @after, @who);');

async function insert(request: Run, project: number, m: MemoryInput, source: { conversation: number | null; message: number | null; agent: number | null; person: string | null }, who: string): Promise<number> {
  const r = await request().input('project', sql.Int, project).input('kind', sql.VarChar(12), m.kind).input('body', sql.NVarChar(600), m.body).input('responsible', sql.NVarChar(200), m.responsible)
    .input('date', sql.VarChar(10), m.date).input('conversation', sql.Int, source.conversation).input('message', sql.Int, source.message).input('agent', sql.Int, source.agent)
    .input('person', sql.NVarChar(320), source.person)
    .query(`INSERT INTO dbo.chat_project_memory (id_project, kind, body, responsible, item_date, id_conversation, id_message, id_agent, created_by) OUTPUT INSERTED.id_memory AS id
            VALUES (@project, @kind, @body, @responsible, CONVERT(date, @date, 23), @conversation, @message, @agent, @person);`);
  const id = r.recordset[0].id as number;
  await note(request, project, id, 'add', null, memoryLine(m), who);
  return id;
}

const setStatus = (request: Run, project: number, id: number, status: MemoryStatus, replacedBy: number | null, who: string) =>
  request().input('project', sql.Int, project).input('id', sql.Int, id).input('status', sql.VarChar(12), status).input('by', sql.Int, replacedBy).input('who', sql.NVarChar(320), who)
    .query(`UPDATE dbo.chat_project_memory SET status = @status, replaced_by = @by, updated_by = @who, updated_at = SYSUTCDATETIME() WHERE id_memory = @id AND id_project = @project AND status = 'active';`);

export async function addMemory(project: number, input: MemoryInput, person: string): Promise<void> {
  await change((request) => insert(request, project, input, { conversation: null, message: null, agent: null, person }, person));
}

/** A member corrects an item, says that it is resolved, or removes it. */
export async function correctMemory(project: number, item: MemoryItem, to: MemoryInput | 'resolved' | 'removed', person: string): Promise<void> {
  await change(async (request) => {
    if (typeof to === 'string') {
      await setStatus(request, project, item.id, to, null, person);
      return note(request, project, item.id, to, memoryLine(item), null, person);
    }
    await request().input('project', sql.Int, project).input('id', sql.Int, item.id).input('kind', sql.VarChar(12), to.kind).input('body', sql.NVarChar(600), to.body)
      .input('responsible', sql.NVarChar(200), to.responsible).input('date', sql.VarChar(10), to.date).input('who', sql.NVarChar(320), person)
      .query(`UPDATE dbo.chat_project_memory SET kind = @kind, body = @body, responsible = @responsible, item_date = CONVERT(date, @date, 23), updated_by = @who, updated_at = SYSUTCDATETIME()
              WHERE id_memory = @id AND id_project = @project AND status = 'active';`);
    return note(request, project, item.id, 'edit', memoryLine(item), memoryLine(to), person);
  });
}

/** What an agent learned in one turn. Every item names a message of that conversation. Repeated or removed items are left out. */
export async function applyAgentMemory(project: number, conversation: number, agent: { id: number; name: string }, operations: MemoryOperation[]): Promise<{ added: number; replaced: number; resolved: number; skipped: number }> {
  const known = await listProjectMemory(project, true);
  const result = { added: 0, replaced: 0, resolved: 0, skipped: 0 };
  const who = agent.name.slice(0, 320);
  await change(async (request) => {
    const messages = await request().input('conversation', sql.Int, conversation).input('project', sql.Int, project).input('ids', sql.NVarChar(sql.MAX), JSON.stringify(operations.map((o) => o.messageId)))
      .query(`SELECT m.id, CONVERT(varchar(23), m.created_at, 126) + 'Z' AS sent_at FROM dbo.chat_message m JOIN dbo.chat_conversation c ON c.id = m.id_conversation JOIN OPENJSON(@ids) j ON TRY_CONVERT(int, j.value) = m.id
              WHERE m.id_conversation = @conversation AND c.id_project = @project;`);
    const real = new Map(messages.recordset.map((r: { id: number; sent_at: string }) => [r.id, r.sent_at]));
    for (const o of operations) {
      const target = known.find((k) => k.id === (o.op === 'add' ? o.replaces : o.id) && k.status === 'active');
      const sentAt = real.get(o.messageId);
      if (!sentAt || (o.op === 'resolve' && !target) || (target && personHasLastWord(target, sentAt))) {
        result.skipped++;
      } else if (o.op === 'resolve') {
        await setStatus(request, project, o.id, 'resolved', null, who);
        await note(request, project, o.id, 'resolved', memoryLine(target!), null, who);
        result.resolved++;
      } else if (known.some((k) => k.id !== target?.id && (k.status === 'active' || k.status === 'removed') && sameMemory(k.body, o.body)) || known.filter((k) => k.status === 'active').length + result.added >= MAX_ACTIVE_MEMORY) {
        result.skipped++;
      } else {
        const id = await insert(request, project, o, { conversation, message: o.messageId, agent: agent.id, person: null }, who);
        result.added++;
        if (target) {
          await setStatus(request, project, target.id, 'superseded', id, who);
          await note(request, project, target.id, 'superseded', memoryLine(target), memoryLine(o), who);
          result.replaced++;
        }
      }
    }
  });
  return result;
}
