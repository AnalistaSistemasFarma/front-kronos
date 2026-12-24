import 'server-only';
import { sql, withMssqlPool } from '../mssqlPool';
import type { LoanInput, MemoryAccess, MemoryLoan, MemorySpace, MemoryState, SpaceKind } from './memory-rules';
import { AgentControlsError } from './store';

/** Spaces and loans of the shared memory. Every change raises the revision of the agents it touches and leaves a history line. */

const iso = (column: string) => `CONVERT(varchar(23), ${column}, 126) + 'Z'`;
const topicsOf = (json: string): string[] => {
  try {
    const value = JSON.parse(json);
    return Array.isArray(value) ? value.filter((t) => typeof t === 'string') : [];
  } catch {
    return [];
  }
};

async function installed(pool: sql.ConnectionPool): Promise<boolean> {
  const r = await pool.request().query<{ id: number | null }>("SELECT OBJECT_ID(N'dbo.agent_memory_loan', N'U') AS id");
  return Boolean(r.recordset[0]?.id);
}

/** What the screen shows for one agent: its spaces, and the loans that it gives or receives. Null: not installed. */
export async function readMemory(idAgent: number): Promise<MemoryState | null> {
  return withMssqlPool(async (pool) => {
    if (!(await installed(pool))) return null;
    const r = await pool.request().input('agent', sql.Int, idAgent).query(`
      SELECT s.code, s.name, s.kind, a.code AS agent, a.display_name AS agent_name, m.access
      FROM dbo.agent_memory_space s LEFT JOIN dbo.agent_memory_member m ON m.id_space = s.id_space AND m.is_active = 1
      LEFT JOIN dbo.agent a ON a.id_agent = m.id_agent ORDER BY s.name, a.display_name;
      SELECT l.id_loan, o.code AS owner, o.display_name AS owner_name, b.code AS borrower, b.display_name AS borrower_name, l.topics_json, l.access,
             l.reason, ${iso('l.ends_at')} AS ends_at, l.created_by
      FROM dbo.agent_memory_loan l JOIN dbo.agent o ON o.id_agent = l.id_owner JOIN dbo.agent b ON b.id_agent = l.id_borrower
      WHERE l.is_active = 1 AND (l.id_owner = @agent OR l.id_borrower = @agent) ORDER BY l.id_loan DESC;
      SELECT TOP 50 CONVERT(varchar(10), day, 126) AS day, place, reads FROM dbo.agent_memory_read
      WHERE id_agent = @agent AND day >= DATEADD(day, -30, SYSUTCDATETIME()) ORDER BY day DESC, place;
      SELECT a.code, a.display_name AS name FROM dbo.agent_control c JOIN dbo.agent a ON a.id_agent = c.id_agent ORDER BY a.display_name;`);
    const [members, loans, reads, agents] = r.recordsets as unknown as [
      Array<{ code: string; name: string; kind: SpaceKind; agent: string | null; agent_name: string; access: MemoryAccess }>,
      Array<{ id_loan: number; owner: string; owner_name: string; borrower: string; borrower_name: string; topics_json: string; access: MemoryAccess; reason: string; ends_at: string; created_by: string }>,
      MemoryState['reads'], MemoryState['agents'],
    ];
    const spaces = new Map<string, MemorySpace>();
    for (const m of members) {
      const space = spaces.get(m.code) ?? { code: m.code, name: m.name, kind: m.kind, members: [] };
      if (m.agent) space.members.push({ agent: m.agent, name: m.agent_name, access: m.access });
      spaces.set(m.code, space);
    }
    return {
      spaces: [...spaces.values()], reads, agents,
      loans: loans.map((l): MemoryLoan => ({
        id: l.id_loan, owner: l.owner, ownerName: l.owner_name, borrower: l.borrower, borrowerName: l.borrower_name, topics: topicsOf(l.topics_json),
        access: l.access, reason: l.reason, endsAt: l.ends_at, createdBy: l.created_by,
      })),
    };
  });
}

/** The part of the signed document that opens memory of others. Null: not installed, so the agent stays isolated. */
export async function grantsFor(idAgent: number) {
  const state = await readMemory(idAgent);
  if (!state) return null;
  const me = await withMssqlPool(async (pool) => {
    const r = await pool.request().input('agent', sql.Int, idAgent).query<{ code: string }>('SELECT code FROM dbo.agent WHERE id_agent = @agent;');
    return r.recordset[0]?.code;
  });
  return {
    spaces: state.spaces.flatMap((s) => s.members.filter((m) => m.agent === me).map((m) => ({ code: s.code, name: s.name, access: m.access }))),
    // The code and not the visible name: a new name of an agent must not change a signed revision.
    loans: state.loans.filter((l) => l.borrower === me).map((l) => ({ id: l.id, owner: l.owner, owner_name: l.owner, topics: l.topics, access: l.access, ends_at: l.endsAt })),
  };
}

type Work = (request: () => sql.Request) => Promise<{ agents: number[]; before: unknown; after: unknown }>;

/** One transaction for a change that touches several agents: work, new revision and history line of each one. */
export async function changeAgents(actor: string, action: string, work: Work): Promise<void> {
  await withMssqlPool(async (pool) => {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const request = () => new sql.Request(tx).input('actor', sql.NVarChar(255), actor.slice(0, 255));
      const { agents, before, after } = await work(request);
      for (const id of new Set(agents)) {
        const done = await request().input('agent', sql.Int, id).input('action', sql.VarChar(20), action)
          .input('before', sql.NVarChar(2000), before ? JSON.stringify(before).slice(0, 2000) : null)
          .input('after', sql.NVarChar(2000), after ? JSON.stringify(after).slice(0, 2000) : null)
          .query(`
            UPDATE dbo.agent_control SET revision = revision + 1, updated_by = @actor, updated_at = SYSUTCDATETIME() WHERE id_agent = @agent;
            INSERT INTO dbo.agent_control_log (id_agent, revision, action, before_json, after_json, changed_by)
            SELECT id_agent, revision, @action, @before, @after, @actor FROM dbo.agent_control WHERE id_agent = @agent;`);
        if (done.rowsAffected[0] !== 1) throw new AgentControlsError('Ese agente no tiene controles configurados.', 404);
      }
      await tx.commit();
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      throw error;
    }
  });
}

export async function controlledAgentId(request: () => sql.Request, code: string): Promise<number> {
  const r = await request().input('code', sql.NVarChar(60), code).query<{ id: number }>('SELECT c.id_agent AS id FROM dbo.agent_control c JOIN dbo.agent a ON a.id_agent = c.id_agent WHERE a.code = @code;');
  if (!r.recordset[0]) throw new AgentControlsError('Ese agente no tiene controles configurados.', 404);
  return r.recordset[0].id;
}

async function requireMemory(): Promise<void> {
  if (!(await withMssqlPool(installed))) throw new AgentControlsError('La memoria compartida todavía no está instalada en este ambiente.', 503);
}

export async function createSpace(idAgent: number, space: { code: string; name: string; kind: SpaceKind }, actor: string): Promise<void> {
  await requireMemory();
  await changeAgents(actor, 'memory-space', async (request) => {
    const r = await request().input('code', sql.VarChar(60), space.code).input('name', sql.NVarChar(120), space.name).input('kind', sql.VarChar(10), space.kind).query(`
      INSERT INTO dbo.agent_memory_space (code, name, kind, created_by) SELECT @code, @name, @kind, @actor
      WHERE NOT EXISTS (SELECT 1 FROM dbo.agent_memory_space WHERE code = @code);`);
    if (r.rowsAffected[0] !== 1) throw new AgentControlsError('Ya existe un espacio con ese nombre.', 409);
    return { agents: [idAgent], before: null, after: space };
  });
}

/** `access` null takes the agent out of the space. */
export async function setMember(idAgent: number, code: string, access: MemoryAccess | null, actor: string): Promise<void> {
  await requireMemory();
  await changeAgents(actor, 'memory-member', async (request) => {
    const space = (await request().input('code', sql.VarChar(60), code).query<{ id: number }>('SELECT id_space AS id FROM dbo.agent_memory_space WHERE code = @code;')).recordset[0];
    if (!space) throw new AgentControlsError('Ese espacio no existe.', 404);
    const r = await request().input('space', sql.Int, space.id).input('agent', sql.Int, idAgent).query<{ access: MemoryAccess }>(`
      UPDATE dbo.agent_memory_member SET is_active = 0, ended_by = @actor, ended_at = SYSUTCDATETIME() OUTPUT deleted.access
      WHERE id_space = @space AND id_agent = @agent AND is_active = 1;`);
    if (access) {
      await request().input('space', sql.Int, space.id).input('agent', sql.Int, idAgent).input('access', sql.VarChar(5), access)
        .query('INSERT INTO dbo.agent_memory_member (id_space, id_agent, access, created_by) VALUES (@space, @agent, @access, @actor);');
    }
    return { agents: [idAgent], before: r.recordset[0] ? { space: code, access: r.recordset[0].access } : null, after: { space: code, access } };
  });
}

export async function createLoan(idOwner: number, loan: LoanInput, actor: string): Promise<void> {
  await requireMemory();
  await changeAgents(actor, 'memory-loan', async (request) => {
    const borrower = await controlledAgentId(request, loan.borrower);
    await request().input('owner', sql.Int, idOwner).input('borrower', sql.Int, borrower).input('topics', sql.NVarChar(2000), JSON.stringify(loan.topics))
      .input('access', sql.VarChar(5), loan.access).input('reason', sql.NVarChar(300), loan.reason).input('ends', sql.VarChar(23), loan.endsAt.slice(0, 23))
      .query(`INSERT INTO dbo.agent_memory_loan (id_owner, id_borrower, topics_json, access, reason, ends_at, created_by)
              VALUES (@owner, @borrower, @topics, @access, @reason, CONVERT(datetime2(3), @ends, 126), @actor);`);
    return { agents: [idOwner, borrower], before: null, after: loan };
  });
}

/** Either side can end a loan. */
export async function endLoan(idAgent: number, id: number, actor: string): Promise<void> {
  await requireMemory();
  await changeAgents(actor, 'memory-loan-end', async (request) => {
    const r = await request().input('loan', sql.Int, id).input('agent', sql.Int, idAgent).query<{ id_owner: number; id_borrower: number; topics_json: string }>(`
      UPDATE dbo.agent_memory_loan SET is_active = 0, ended_by = @actor, ended_at = SYSUTCDATETIME() OUTPUT deleted.id_owner, deleted.id_borrower, deleted.topics_json
      WHERE id_loan = @loan AND is_active = 1 AND (id_owner = @agent OR id_borrower = @agent);`);
    const loan = r.recordset[0];
    if (!loan) throw new AgentControlsError('Ese préstamo ya no está activo.', 409);
    return { agents: [loan.id_owner, loan.id_borrower], before: { loan: id, topics: topicsOf(loan.topics_json) }, after: null };
  });
}

export async function saveMemoryReads(idAgent: number, reads: MemoryState['reads']): Promise<void> {
  if (!reads.length) return;
  await withMssqlPool(async (pool) => {
    if (!(await installed(pool))) return;
    for (const r of reads.slice(0, 50)) {
      await pool.request().input('agent', sql.Int, idAgent).input('day', sql.VarChar(10), r.day).input('place', sql.NVarChar(120), r.place).input('reads', sql.Int, r.reads).query(`
        UPDATE dbo.agent_memory_read SET reads = @reads WHERE id_agent = @agent AND day = @day AND place = @place;
        IF @@ROWCOUNT = 0 INSERT INTO dbo.agent_memory_read (id_agent, day, place, reads) VALUES (@agent, @day, @place, @reads);`);
    }
  });
}
