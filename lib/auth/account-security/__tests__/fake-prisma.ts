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
