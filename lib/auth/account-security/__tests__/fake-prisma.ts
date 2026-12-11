/**
 * In-memory stand-in for the Prisma calls used by the account security stores. Only the
 * shapes those stores use are implemented; the real SQL runs in tests/integration.
 */
type Where = Record<string, unknown>;

interface FailureRow { id: number; identifier: string; client_ip: string | null; provider: string; failed_at: Date }
interface LockRow { identifier: string; id_user: string | null; provider: string; failed_attempts: number; locked_at: Date; locked_until: Date | null }

function matchDate(value: Date, cond: unknown): boolean {
  if (!cond || typeof cond !== 'object') return true;
  const c = cond as { gte?: Date; lte?: Date; lt?: Date };
  if (c.gte && value < c.gte) return false;
  if (c.lte && value > c.lte) return false;
  if (c.lt && value >= c.lt) return false;
  return true;
}

function matchFailure(r: FailureRow, w: Where = {}): boolean {
  if ('identifier' in w && r.identifier !== w.identifier) return false;
  if ('client_ip' in w && r.client_ip !== w.client_ip) return false;
  if ('failed_at' in w && !matchDate(r.failed_at, w.failed_at)) return false;
  return true;
}

export function createFakePrisma() {
  let seq = 0;
  const failures: FailureRow[] = [];
  const locks = new Map<string, LockRow>();
  const userAudit: Array<Record<string, unknown>> = [];
  const users = new Map<string, { id: string; password: string | null }>();
  const history: Array<{ id: number; id_user: string; password_hash: string; created_at: Date; created_by: string | null }> = [];
  const states = new Map<string, Record<string, unknown>>();

  const db = {
    failures,
    locks,
    userAudit,
    loginFailure: {
      create: async ({ data }: { data: Omit<FailureRow, 'id'> }) => {
        const row = { id: ++seq, ...data, failed_at: data.failed_at ?? new Date() };
        failures.push(row);
        return row;
      },
      count: async ({ where }: { where: Where }) => failures.filter((r) => matchFailure(r, where)).length,
      findFirst: async ({ where }: { where: Where }) =>
        failures.filter((r) => matchFailure(r, where)).sort((a, b) => a.failed_at.getTime() - b.failed_at.getTime())[0] ?? null,
      deleteMany: async ({ where }: { where: Where }) => {
        let count = 0;
        for (let i = failures.length - 1; i >= 0; i--) {
          if (matchFailure(failures[i]!, where)) {
            failures.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
    loginLockout: {
      findUnique: async ({ where }: { where: { identifier: string } }) => locks.get(where.identifier) ?? null,
      findMany: async ({ where }: { where: { identifier: { in: string[] } } }) =>
        where.identifier.in.map((i) => locks.get(i)).filter(Boolean) as LockRow[],
      create: async ({ data }: { data: LockRow }) => {
        if (locks.has(data.identifier)) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        locks.set(data.identifier, { ...data });
        return data;
      },
      deleteMany: async ({ where }: { where: { identifier: string; locked_until?: { lte: Date } } }) => {
        const lock = locks.get(where.identifier);
        if (!lock) return { count: 0 };
        if (where.locked_until && !(lock.locked_until && lock.locked_until <= where.locked_until.lte)) return { count: 0 };
        locks.delete(where.identifier);
        return { count: 1 };
      },
    },
    users,
    history,
    states,
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => users.get(where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: { password?: string } }) => {
        const u = users.get(where.id);
        if (!u) throw new Error('not found');
        Object.assign(u, data);
        return u;
      },
    },
    userPasswordHistory: {
      create: async ({ data }: { data: { id_user: string; password_hash: string; created_at?: Date; created_by?: string | null } }) => {
        const row = { id: ++seq, created_at: new Date(), created_by: null, ...data };
        history.push(row as (typeof history)[number]);
        return row;
      },
      findMany: async ({ where, take, skip }: { where: { id_user: string }; take?: number; skip?: number }) => {
        const rows = history
          .filter((h) => h.id_user === where.id_user)
          .sort((a, b) => b.created_at.getTime() - a.created_at.getTime() || b.id - a.id);
        return rows.slice(skip ?? 0, take === undefined ? undefined : (skip ?? 0) + take);
      },
      deleteMany: async ({ where }: { where: { id: { in: number[] } } }) => {
        let count = 0;
        for (let i = history.length - 1; i >= 0; i--) {
          if (where.id.in.includes(history[i]!.id)) {
            history.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
    userCredentialState: {
      findUnique: async ({ where }: { where: { id_user: string } }) => states.get(where.id_user) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        if (states.has(String(data.id_user))) throw Object.assign(new Error('dup'), { code: 'P2002' });
        states.set(String(data.id_user), { must_change_reason: null, ...data });
        return data;
      },
      update: async ({ where, data }: { where: { id_user: string }; data: Record<string, unknown> }) => {
        const row = states.get(where.id_user);
        if (!row) throw new Error('not found');
        Object.assign(row, data);
        return row;
      },
      upsert: async ({ where, create, update }: { where: { id_user: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const row = states.get(where.id_user);
        if (row) Object.assign(row, update);
        else states.set(where.id_user, { ...create });
        return states.get(where.id_user);
      },
    },
    userAuditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        userAudit.push(data);
        return data;
      },
    },
    $executeRaw: async () => 0,
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(db),
  };
  return db;
}
