import bcrypt from 'bcryptjs';
import type { PrismaClient } from '../../../app/generated/prisma';
import { describePasswordPolicy, passwordPolicyFromSettings, validatePassword } from '../../auth/account-security/password-policy';
import { PASSWORD_BCRYPT_COST } from '../../auth/account-security/password-store';
import type { SecuritySettings } from '../../auth/account-security/settings';
import { SGC_AUDIT_ACTIONS, writeSgcAudit } from '../audit';
import { SgcError } from '../errors';
import { assertReauthNotLocked, signaturePasswordRows } from '../signature/reauth';
import {
  isRecentLogin,
  parseSignaturePasswordInput,
  signaturePasswordDenial,
  type SgcReauthMode,
  type SgcSignaturePasswordAction,
  type SgcSignaturePasswordStatus,
} from '../signature/signaturePassword';
import type { SgcActor, SgcDb } from './catalogs';
import { withSgcAppLock } from './lock';

/**
 * Storage of the personal SIGNATURE PASSWORD (COD-15, URS-FIR-02) in sgc.signature_password
 * (insert only, created by prisma/manual/2026-12-15-sgc-signature-password-*.sql). Raw SQL on
 * purpose (no Prisma model). The clear password never leaves this module: only its bcrypt hash is
 * stored, and failures count in the same lockout as the signing re-authentication.
 */

type RawDb = Pick<PrismaClient, '$queryRaw' | '$executeRaw'>;

function lower(email: string): string {
  return email.trim().toLowerCase();
}

async function tableExists(db: Pick<PrismaClient, '$queryRaw'>): Promise<boolean> {
  const rows = await db.$queryRaw<{ ok: number }[]>`SELECT CASE WHEN OBJECT_ID(N'sgc.signature_password', N'U') IS NULL THEN 0 ELSE 1 END AS ok`;
  return rows[0]?.ok === 1;
}

/** Re-authentication mode: an active person WITH a SynerLink password signs with it; without one, with the signature password. */
export async function reauthModeOf(db: Pick<PrismaClient, '$queryRaw'>, email: string): Promise<SgcReauthMode> {
  const rows = await db.$queryRaw<{ password: string | null }[]>`
    SELECT TOP 1 password FROM [dbo].[user] WHERE LOWER(LTRIM(RTRIM(email))) = ${lower(email)}`;
  return rows[0]?.password ? 'cuenta' : 'firma';
}

export interface SgcSessionInfo {
  /** NextAuth provider of the session (azure-ad = Microsoft). */
  provider: string | null;
  /** When the session signed in (ms since epoch). */
  authAt: number | null;
}

export async function getSignaturePasswordStatus(db: Pick<PrismaClient, '$queryRaw'>, email: string, session: SgcSessionInfo, settings: SecuritySettings, now: Date): Promise<SgcSignaturePasswordStatus> {
  const [mode, rows] = await Promise.all([reauthModeOf(db, email), signaturePasswordRows(db, email, 1)]);
  const current = rows[0]?.password_hash ? rows[0] : null;
  const microsoftSession = session.provider === 'azure-ad';
  return {
    mode,
    configured: Boolean(current),
    configuredAt: current ? current.created_at.toISOString() : null,
    microsoftSession,
    recentMicrosoftLogin: microsoftSession && isRecentLogin(session.authAt, now),
    policy: describePasswordPolicy(passwordPolicyFromSettings(settings)),
  };
}

const ACTION_AUDIT: Record<SgcSignaturePasswordAction, (typeof SGC_AUDIT_ACTIONS)[keyof typeof SGC_AUDIT_ACTIONS]> = {
  set: SGC_AUDIT_ACTIONS.firmaContrasenaDefinida,
  change: SGC_AUDIT_ACTIONS.firmaContrasenaCambiada,
  reset: SGC_AUDIT_ACTIONS.firmaContrasenaRestablecida,
};

/**
 * Sets, changes or resets the signature password of the person of the SESSION. A reset (forgotten
 * password, recent Microsoft sign-in) stores the new password directly. Strength and reuse follow
 * the account-security password policy.
 */
export async function saveSignaturePassword(
  db: SgcDb,
  raw: unknown,
  actor: SgcActor,
  session: SgcSessionInfo,
  settings: SecuritySettings,
  now: Date = new Date()
): Promise<SgcSignaturePasswordStatus> {
  const email = lower(actor.email);
  const input = parseSignaturePasswordInput(raw);
  if (!(await tableExists(db))) throw new SgcError('La contraseña de firma aún no está disponible. Avise a Sistemas.', 503);
  const status = await getSignaturePasswordStatus(db, email, session, settings, now);
  const denial = signaturePasswordDenial(input.action, status);
  if (denial) throw new SgcError(denial, 409);
  const errors = validatePassword(input.password, passwordPolicyFromSettings(settings));
  if (errors.length) throw new SgcError(errors.join(' '), 400);

  return withSgcAppLock(db, `sgc-reautenticacion-${email}`, { waitMs: 0, busyMessage: 'Hay otra operación de firma suya en curso. Espere e intente de nuevo.', holdMs: 60_000 }, async (tx) => {
    const history = await signaturePasswordRows(tx, email, Math.max(1, settings.passwordHistoryCount));
    if (input.action === 'change') {
      await assertReauthNotLocked(tx, email, now);
      const hash = history[0]?.password_hash?.trim() ?? null;
      const ok = hash ? await bcrypt.compare(input.currentPassword ?? '', hash) : false;
      if (!ok) {
        await writeSgcAudit(tx, {
          idCompany: null,
          actorEmail: email,
          action: SGC_AUDIT_ACTIONS.firmaReautenticacionFallida,
          entity: 'signature_password',
          detail: 'Contraseña de firma actual incorrecta al cambiarla. No se cambió.',
          ip: actor.ip,
          userAgent: actor.userAgent,
        });
        return { failed: true } as const;
      }
    }
    if (settings.passwordHistoryCount > 0) {
      for (const h of history) {
        if (h.password_hash && (await bcrypt.compare(input.password, h.password_hash.trim()).catch(() => false))) {
          throw new SgcError(settings.passwordHistoryCount === 1 ? 'La nueva contraseña de firma no puede ser igual a la actual.' : `La nueva contraseña de firma no puede ser igual a ninguna de las últimas ${settings.passwordHistoryCount}.`, 400);
        }
      }
    }
    const hash = await bcrypt.hash(input.password, PASSWORD_BCRYPT_COST);
    await (tx as unknown as RawDb).$executeRaw`
      INSERT INTO [sgc].[signature_password] (user_email, password_hash, action, created_by, created_at, ip, user_agent)
      VALUES (${email}, ${hash}, ${input.action}, ${email}, ${now}, ${actor.ip ?? null}, ${actor.userAgent?.slice(0, 400) ?? null})`;
    await writeSgcAudit(tx, {
      idCompany: null,
      actorEmail: email,
      action: ACTION_AUDIT[input.action],
      entity: 'signature_password',
      after: { action: input.action, provider: session.provider },
      ip: actor.ip,
      userAgent: actor.userAgent,
    });
    return { failed: false } as const;
  }).then(async (r) => {
    if (r.failed) throw new SgcError('Contraseña de firma actual incorrecta: no se cambió.', 403);
    return getSignaturePasswordStatus(db, email, session, settings, now);
  });
}
