import { SGC_AUDIT_ACTIONS, writeSgcAudit } from '../audit';
import { SgcError, isUniqueViolation } from '../errors';
import { normalizeSharedAccountInput } from '../sharedAccounts';
import type { SgcActor, SgcDb } from './catalogs';

/**
 * SHARED ACCOUNTS of each company (COD-09, URS-ACC-01), table
 * sgc.shared_account (prisma/manual/2026-12-15-sgc-shared-accounts-*.sql; it
 * is not in the Prisma schema, so it is read with parameterized raw SQL).
 * Quality registers a shared/generic email with a reason; a row is never
 * deleted, only deactivated (who, when, why). Every change goes to the config
 * change log and the SGC audit log.
 */

export const SGC_SHARED_ACCOUNT_ENTITY = 'shared_account';

interface SharedAccountRow {
  id_shared_account: number;
  id_company: number;
  email: string;
  reason: string;
  is_active: boolean;
  created_by: string;
  created_at: Date;
  deactivated_by: string | null;
  deactivated_at: Date | null;
  deactivation_reason: string | null;
}

type RawDb = Pick<SgcDb, '$queryRaw'>;

/** SQL Server "Invalid object name" (the manual script has not been applied yet). */
function isMissingTable(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return /Invalid object name 'sgc\.shared_account'/i.test(msg);
}

/** Companies where the email is an ACTIVE shared account. */
export async function getSharedAccountCompanyIds(db: RawDb, email: string): Promise<Set<number>> {
  const e = email.trim().toLowerCase();
  if (!e) return new Set();
  try {
    const rows = await db.$queryRaw<{ id_company: number }[]>`SELECT id_company FROM sgc.shared_account WHERE email = ${e} AND is_active = 1`;
    return new Set(rows.map((r) => Number(r.id_company)));
  } catch (err) {
    if (isMissingTable(err)) {
      console.warn('[sgc/shared-accounts] sgc.shared_account does not exist yet: apply prisma/manual/2026-12-15-sgc-shared-accounts-*.sql');
      return new Set();
    }
    throw err;
  }
}

/** Full list of the company (active and inactive: the history stays visible). */
export async function listSharedAccounts(db: RawDb, idCompany: number) {
  const rows = await db.$queryRaw<SharedAccountRow[]>`
    SELECT id_shared_account, id_company, email, reason, is_active, created_by, created_at, deactivated_by, deactivated_at, deactivation_reason
    FROM sgc.shared_account WHERE id_company = ${idCompany} ORDER BY is_active DESC, email ASC, id_shared_account DESC`;
  return rows.map((r) => ({
    id: r.id_shared_account,
    email: r.email,
    reason: r.reason,
    active: Boolean(r.is_active),
    createdBy: r.created_by,
    createdAt: new Date(r.created_at).toISOString(),
    deactivatedBy: r.deactivated_by,
    deactivatedAt: r.deactivated_at ? new Date(r.deactivated_at).toISOString() : null,
    deactivationReason: r.deactivation_reason,
  }));
}

export async function addSharedAccount(db: SgcDb, idCompany: number, raw: { email?: unknown; reason?: unknown }, actor: SgcActor) {
  const input = normalizeSharedAccountInput(raw);
  const me = actor.email.trim().toLowerCase();
  if (input.email === me) throw new SgcError('No puede marcar su propia cuenta como compartida.', 409);
  try {
    return await db.$transaction(async (tx) => {
      const dup = await tx.$queryRaw<{ n: number }[]>`SELECT COUNT(*) AS n FROM sgc.shared_account WITH (UPDLOCK, HOLDLOCK) WHERE id_company = ${idCompany} AND email = ${input.email} AND is_active = 1`;
      if (Number(dup[0]?.n ?? 0) > 0) throw new SgcError('Ese correo ya está registrado como cuenta compartida.', 409);
      const created = await tx.$queryRaw<{ id: number }[]>`
        INSERT INTO sgc.shared_account (id_company, email, reason, created_by) OUTPUT INSERTED.id_shared_account AS id
        VALUES (${idCompany}, ${input.email}, ${input.reason}, ${me})`;
      const id = Number(created[0].id);
      await tx.sgcConfigChangeLog.create({
        data: { id_company: idCompany, actor_email: me, entity: SGC_SHARED_ACCOUNT_ENTITY, entity_id: String(id), action: SGC_AUDIT_ACTIONS.sharedAccountAdded, reason: input.reason, before_json: null, after_json: JSON.stringify({ email: input.email, active: true }), ip: actor.ip ?? null, user_agent: actor.userAgent ?? null },
      });
      await writeSgcAudit(tx, { idCompany, actorEmail: me, action: SGC_AUDIT_ACTIONS.sharedAccountAdded, entity: SGC_SHARED_ACCOUNT_ENTITY, entityId: id, after: { email: input.email, active: true }, detail: input.reason, ip: actor.ip, userAgent: actor.userAgent });
      return { id };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new SgcError('Ese correo ya está registrado como cuenta compartida.', 409);
    throw e;
  }
}

export async function deactivateSharedAccount(db: SgcDb, idCompany: number, id: number, raw: { reason?: unknown }, actor: SgcActor) {
  const reason = typeof raw?.reason === 'string' ? raw.reason.trim() : '';
  if (reason.length < 5) throw new SgcError('Escriba el motivo (mínimo 5 caracteres).');
  const me = actor.email.trim().toLowerCase();
  await db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<SharedAccountRow[]>`SELECT id_shared_account, id_company, email, is_active FROM sgc.shared_account WITH (UPDLOCK) WHERE id_shared_account = ${id}`;
    const row = rows[0];
    if (!row || Number(row.id_company) !== idCompany) throw new SgcError('Registro no encontrado.', 404);
    if (!row.is_active) throw new SgcError('El registro ya estaba inactivo.', 409);
    await tx.$executeRaw`
      UPDATE sgc.shared_account SET is_active = 0, deactivated_by = ${me}, deactivated_at = CURRENT_TIMESTAMP, deactivation_reason = ${reason.slice(0, 1000)}
      WHERE id_shared_account = ${id} AND is_active = 1`;
    await tx.sgcConfigChangeLog.create({
      data: { id_company: idCompany, actor_email: me, entity: SGC_SHARED_ACCOUNT_ENTITY, entity_id: String(id), action: SGC_AUDIT_ACTIONS.sharedAccountDeactivated, reason: reason.slice(0, 1000), before_json: JSON.stringify({ email: row.email, active: true }), after_json: JSON.stringify({ email: row.email, active: false }), ip: actor.ip ?? null, user_agent: actor.userAgent ?? null },
    });
    await writeSgcAudit(tx, { idCompany, actorEmail: me, action: SGC_AUDIT_ACTIONS.sharedAccountDeactivated, entity: SGC_SHARED_ACCOUNT_ENTITY, entityId: id, before: { email: row.email, active: true }, after: { active: false }, detail: reason, ip: actor.ip, userAgent: actor.userAgent });
  });
  return { ok: true };
}
