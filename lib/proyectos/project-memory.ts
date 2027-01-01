import 'server-only';
import { hideSecrets } from '../chat/hide-secrets';
import { sql, withMssqlPool } from '../mssqlPool';
import { memoryProblem } from './memory-privacy';
import {
  isErased, isOfPerson, MAX_ACTIVE_MEMORY, memoryLine, personHasLastWord, sameMemory, type MemoryInput, type MemoryItem, type MemoryKind, type MemoryOperation, type MemoryStatus,
} from './project-memory-rules';

/** Memory of a project in the database. Each change and its history line go in one transaction, and the changes of one project go one after the other. */

export class MemoryError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const gone = () => new MemoryError('Ese recuerdo ya cambió o ya no está vigente. Actualice la página.', 404);

async function installed(pool: sql.ConnectionPool): Promise<boolean> {
  return Boolean((await pool.request().query<{ id: number | null }>("SELECT OBJECT_ID(N'dbo.chat_project_memory', N'U') AS id")).recordset[0]?.id);
}

const SELECT = `
  SELECT m.id_memory, m.kind, m.body, m.responsible, CONVERT(char(10), m.item_date, 23) AS item_date, m.status, m.replaced_by, m.id_conversation, c.title, m.id_message,
         COALESCE(a.display_name, LTRIM(RTRIM(u.name)), m.created_by) AS author, m.id_agent, COALESCE(LTRIM(RTRIM(w.name)), m.updated_by) AS updated_by,
         CONVERT(varchar(23), m.updated_at, 126) + 'Z' AS updated_at, CONVERT(varchar(23), m.created_at, 126) + 'Z' AS created_at
  FROM dbo.chat_project_memory m LEFT JOIN dbo.chat_conversation c ON c.id = m.id_conversation LEFT JOIN dbo.agent a ON a.id_agent = m.id_agent
    LEFT JOIN dbo.[user] u ON u.email = m.created_by LEFT JOIN dbo.[user] w ON w.email = m.updated_by
  WHERE m.id_project = @project`;

const masked = (text: unknown) => (typeof text === 'string' ? hideSecrets(text) : null);

function toItem(r: Record<string, unknown>): MemoryItem {
  return {
    id: r.id_memory as number, kind: r.kind as MemoryKind, body: masked(r.body) ?? '', responsible: masked(r.responsible), date: r.item_date as string,
    status: r.status as MemoryStatus, replacedBy: (r.replaced_by as number) ?? null, idConversation: (r.id_conversation as number) ?? null,
    conversationTitle: masked(r.title), idMessage: (r.id_message as number) ?? null, author: String(r.author ?? ''), byAgent: r.id_agent !== null,
    updatedBy: (r.updated_by as string) ?? null, updatedAt: (r.updated_at as string) ?? null, createdAt: r.created_at as string,
  };
}

async function read(request: sql.Request, idProject: number, where = ''): Promise<MemoryItem[]> {
  const r = await request.input('project', sql.Int, idProject)
    .query(`${SELECT} ${where} ORDER BY CASE m.status WHEN 'active' THEN 0 ELSE 1 END, m.item_date DESC, m.id_memory DESC OFFSET 0 ROWS FETCH NEXT 500 ROWS ONLY;`);
  return (r.recordset as Array<Record<string, unknown>>).map(toItem);
}

/** `history`: also what is no longer valid. What was deleted for ever never comes. Without the table (an environment before the script) the memory is empty. */
export async function listProjectMemory(idProject: number, history = false): Promise<MemoryItem[]> {
  return withMssqlPool(async (pool) => {
    if (!(await installed(pool))) return [];
    return (await read(pool.request(), idProject, history ? '' : "AND m.status = 'active'")).filter((m) => !isErased(m));
  });
}

export async function memoryHistory(idProject: number) {
  return withMssqlPool(async (pool) => {
    if (!(await installed(pool))) return [];
    const r = await pool.request().input('project', sql.Int, idProject).query(`
      SELECT TOP 60 l.id_log AS id, l.action, l.before_text AS [before], l.after_text AS [after], COALESCE(LTRIM(RTRIM(u.name)), l.changed_by) AS who, CONVERT(varchar(23), l.changed_at, 126) + 'Z' AS at
      FROM dbo.chat_project_memory_log l LEFT JOIN dbo.[user] u ON u.email = l.changed_by WHERE l.id_project = @project ORDER BY l.id_log DESC;`);
    return (r.recordset as Array<{ id: number; action: string; before: string | null; after: string | null; who: string; at: string }>)
      .map((h) => ({ ...h, before: masked(h.before), after: masked(h.after) }));
  });
}

type Run = () => sql.Request;

/** One change at a time in each project: what is read here stays true until the end of the transaction. */
async function change<T>(project: number, work: (request: Run) => Promise<T>): Promise<T> {
  return withMssqlPool(async (pool) => {
    if (!(await installed(pool))) throw new MemoryError('La memoria de proyectos todavía no está instalada en este ambiente.', 503);
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const lock = await new sql.Request(tx).input('name', sql.NVarChar(255), `project-memory-${project}`)
        .query("DECLARE @r int; EXEC @r = sp_getapplock @Resource = @name, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 5000; SELECT @r AS result;");
      if (!(lock.recordset[0]?.result >= 0)) throw new MemoryError('Otra persona está cambiando la memoria. Inténtelo de nuevo.', 409);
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

/** The times come from the application, like the times of the messages: the clock of the database can differ, and the two are compared. */
async function insert(request: Run, project: number, m: MemoryInput, source: { conversation: number | null; message: number | null; agent: number | null; person: string | null }, who: string): Promise<number> {
  const r = await request().input('project', sql.Int, project).input('kind', sql.VarChar(12), m.kind).input('body', sql.NVarChar(600), m.body).input('responsible', sql.NVarChar(200), m.responsible)
    .input('date', sql.VarChar(10), m.date).input('conversation', sql.Int, source.conversation).input('message', sql.Int, source.message).input('agent', sql.Int, source.agent)
    .input('person', sql.NVarChar(320), source.person).input('now', sql.DateTime2(3), new Date())
    .query(`INSERT INTO dbo.chat_project_memory (id_project, kind, body, responsible, item_date, id_conversation, id_message, id_agent, created_by, created_at) OUTPUT INSERTED.id_memory AS id
            VALUES (@project, @kind, @body, @responsible, CONVERT(date, @date, 23), @conversation, @message, @agent, @person, @now);`);
  const id = r.recordset[0].id as number;
  await note(request, project, id, 'add', null, memoryLine(m), who);
  return id;
}

/**
 * Nothing changed: the item is not active any more, so the history must not say that it changed. The statements return the changed rows
 * (OUTPUT) because `rowsAffected` comes empty when a previous query left SET NOCOUNT ON in the connection.
 */
const mustChange = (r: { recordset?: unknown[] }) => {
  if (!r.recordset?.length) throw gone();
};

async function setStatus(request: Run, project: number, id: number, status: MemoryStatus, replacedBy: number | null, who: string): Promise<void> {
  mustChange(await request().input('project', sql.Int, project).input('id', sql.Int, id).input('status', sql.VarChar(12), status).input('by', sql.Int, replacedBy).input('who', sql.NVarChar(320), who)
    .input('now', sql.DateTime2(3), new Date())
    .query(`UPDATE dbo.chat_project_memory SET status = @status, replaced_by = @by, updated_by = @who, updated_at = @now OUTPUT INSERTED.id_memory WHERE id_memory = @id AND id_project = @project AND status = 'active';`));
}

const check = (m: MemoryInput) => {
  const problem = memoryProblem(m);
  if (problem) throw new MemoryError(problem, 400);
};

export async function addMemory(project: number, input: MemoryInput, person: string): Promise<void> {
  check(input);
  await change(project, async (request) => {
    if ((await read(request(), project, "AND m.status = 'active'")).length >= MAX_ACTIVE_MEMORY) {
      throw new MemoryError(`La memoria ya tiene ${MAX_ACTIVE_MEMORY} recuerdos vigentes. Retire los que ya no sirven antes de agregar otro.`, 409);
    }
    await insert(request, project, input, { conversation: null, message: null, agent: null, person }, person);
  });
}

/** A member corrects an active item, says that it is resolved, or removes it. */
export async function correctMemory(project: number, id: number, to: MemoryInput | 'resolved' | 'removed', person: string): Promise<void> {
  if (typeof to !== 'string') check(to);
  await change(project, async (request) => {
    const item = (await read(request(), project, "AND m.status = 'active'")).find((m) => m.id === id);
    if (!item) throw gone();
    if (typeof to === 'string') {
      await setStatus(request, project, id, to, null, person);
      return note(request, project, id, to, memoryLine(item), null, person);
    }
    mustChange(await request().input('project', sql.Int, project).input('id', sql.Int, id).input('kind', sql.VarChar(12), to.kind).input('body', sql.NVarChar(600), to.body)
      .input('responsible', sql.NVarChar(200), to.responsible).input('date', sql.VarChar(10), to.date).input('who', sql.NVarChar(320), person).input('now', sql.DateTime2(3), new Date())
      .query(`UPDATE dbo.chat_project_memory SET kind = @kind, body = @body, responsible = @responsible, item_date = CONVERT(date, @date, 23), updated_by = @who, updated_at = @now OUTPUT INSERTED.id_memory
              WHERE id_memory = @id AND id_project = @project AND status = 'active';`));
    return note(request, project, id, 'edit', memoryLine(item), memoryLine(to), person);
  });
}

/**
 * The owner deletes the text of an item for ever, in any state: in the item, in its history, and in the history line of the item that it
 * replaced. Who did it and when stay. The message where it was said stays in its conversation.
 */
export async function eraseMemory(project: number, id: number, person: string): Promise<void> {
  await change(project, async (request) => {
    mustChange(await request().input('project', sql.Int, project).input('id', sql.Int, id).input('who', sql.NVarChar(320), person).input('now', sql.DateTime2(3), new Date())
      .query(`UPDATE dbo.chat_project_memory SET body = N'', responsible = NULL, status = 'removed', updated_by = @who, updated_at = @now OUTPUT INSERTED.id_memory
              WHERE id_memory = @id AND id_project = @project AND NOT (status = 'removed' AND body = N'');`));
    await request().input('project', sql.Int, project).input('id', sql.Int, id).query(`
      UPDATE dbo.chat_project_memory_log SET before_text = NULL, after_text = NULL WHERE id_project = @project AND id_memory = @id;
      UPDATE dbo.chat_project_memory_log SET after_text = NULL WHERE id_project = @project AND action = 'superseded'
        AND id_memory IN (SELECT id_memory FROM dbo.chat_project_memory WHERE id_project = @project AND replaced_by = @id);`);
    await note(request, project, id, 'erased', null, null, person);
  });
}

/** `index`: the place of the item in the request. The text never comes back: it can be a secret. */
export interface AgentMemoryResult { added: number; replaced: number; resolved: number; skipped: number; refused: Array<{ index: number; messageId: number; reason: string }> }

/**
 * What an agent learned in one turn. Every item names a message of that conversation. Left out, each one with its reason (`refused`): what repeats the memory or this
 * same batch, what a person removed, secrets and personal data, and what would change the words of a person without a later message of a person.
 */
export async function applyAgentMemory(project: number, conversation: number, agent: { id: number; name: string }, operations: MemoryOperation[]): Promise<AgentMemoryResult> {
  const result: AgentMemoryResult = { added: 0, replaced: 0, resolved: 0, skipped: 0, refused: [] };
  const who = agent.name.slice(0, 320);
  await change(project, async (request) => {
    const known = await read(request(), project);
    const messages = await request().input('conversation', sql.Int, conversation).input('project', sql.Int, project).input('ids', sql.NVarChar(sql.MAX), JSON.stringify(operations.map((o) => o.messageId)))
      .query(`SELECT m.id, m.role, CONVERT(varchar(23), m.created_at, 126) + 'Z' AS sent_at FROM dbo.chat_message m JOIN dbo.chat_conversation c ON c.id = m.id_conversation JOIN OPENJSON(@ids) j ON TRY_CONVERT(int, j.value) = m.id
              WHERE m.id_conversation = @conversation AND c.id_project = @project;`);
    const real = new Map(messages.recordset.map((r: { id: number; role: string; sent_at: string }) => [r.id, r]));
    /** Said before, or removed by a person. From the message of an erased item nothing is learned again. */
    const repeated = (o: MemoryOperation & { op: 'add' }, target?: { id: number }) =>
      known.some((k) => k.id !== target?.id && (k.status === 'active' || k.status === 'removed') && (isErased(k) ? k.idMessage === o.messageId : sameMemory(k.body, o.body)));
    const refusal = (o: MemoryOperation, target: MemoryItem | undefined): string | null => {
      const message = real.get(o.messageId);
      if (!message) return 'El mensaje de origen no está en esta conversación.';
      if (o.op === 'resolve' && !target) return 'Ese recuerdo ya no está vigente.';
      if (target && isOfPerson(target) && (message.role !== 'user' || personHasLastWord(target, message.sent_at))) return 'Una persona escribió ese recuerdo. Solo cambia con un mensaje posterior de una persona.';
      if (o.op === 'resolve') return null;
      const problem = memoryProblem(o);
      if (problem) return problem;
      if (repeated(o, target)) return 'Ya está en la memoria, o una persona lo retiró.';
      return !target && known.filter((k) => k.status === 'active').length >= MAX_ACTIVE_MEMORY ? `La memoria ya tiene ${MAX_ACTIVE_MEMORY} recuerdos vigentes.` : null;
    };
    for (const [index, o] of operations.entries()) {
      const target = known.find((k) => k.id === (o.op === 'add' ? o.replaces : o.id) && k.status === 'active');
      const reason = refusal(o, target);
      if (reason) {
        result.skipped++;
        result.refused.push({ index, messageId: o.messageId, reason });
      } else if (o.op === 'resolve') {
        await setStatus(request, project, o.id, 'resolved', null, who);
        await note(request, project, o.id, 'resolved', memoryLine(target!), null, who);
        target!.status = 'resolved';
        result.resolved++;
      } else {
        const id = await insert(request, project, o, { conversation, message: o.messageId, agent: agent.id, person: null }, who);
        known.push({
          id, kind: o.kind, body: o.body, responsible: o.responsible, date: o.date, status: 'active', replacedBy: null, idConversation: conversation, conversationTitle: null, idMessage: o.messageId,
          author: who, byAgent: true, updatedBy: null, updatedAt: null, createdAt: new Date().toISOString(),
        });
        result.added++;
        if (target) {
          await setStatus(request, project, target.id, 'superseded', id, who);
          await note(request, project, target.id, 'superseded', memoryLine(target), memoryLine(o), who);
          target.status = 'superseded';
          result.replaced++;
        }
      }
    }
  });
  return result;
}
