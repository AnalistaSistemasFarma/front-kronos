import { SgcError } from '../errors';

/**
 * PERSONAL SIGNATURE PASSWORD (COD-15, URS-FIR-02) — pure rules, safe for the browser.
 *
 * People who log in with Microsoft (Entra ID) have no SynerLink password, so they could not
 * re-authenticate when signing. They define a personal "contraseña de firma" once (with their
 * Microsoft session), stored as a bcrypt hash in sgc.signature_password (insert only: every set,
 * change or reset is a new row). At signing, a person WITHOUT a SynerLink password writes the
 * signature password instead; a person with a SynerLink password keeps using it.
 */

export const SGC_SIGNATURE_PASSWORD_AUTH_METHOD = 'contrasena_firma';
export const SGC_SIGNATURE_PASSWORD_AUTH_METHOD_LABEL = 'Contraseña de firma personal (reautenticación al firmar)';

/** Where the person defines it (the «Mi firma» page of the SGC). */
export const SGC_SIGNATURE_PASSWORD_PAGE_LABEL = 'SGC documental › Mi firma › Contraseña de firma';

/** A reset (forgotten password) needs a Microsoft sign-in this recent. */
export const SGC_SIGNATURE_PASSWORD_RECENT_LOGIN_MINUTES = 15;

export const SGC_SIGNATURE_PASSWORD_ACTIONS = ['set', 'change', 'reset'] as const;
export type SgcSignaturePasswordAction = (typeof SGC_SIGNATURE_PASSWORD_ACTIONS)[number];

/** How the person re-authenticates at signing: SynerLink account password or personal signature password. */
export type SgcReauthMode = 'cuenta' | 'firma';

export interface SgcSignaturePasswordStatus {
  mode: SgcReauthMode;
  /** The person has a usable signature password (latest row with a hash). */
  configured: boolean;
  configuredAt: string | null;
  /** The session was opened with Microsoft (needed to set or reset). */
  microsoftSession: boolean;
  /** Microsoft sign-in within the last SGC_SIGNATURE_PASSWORD_RECENT_LOGIN_MINUTES (needed to reset). */
  recentMicrosoftLogin: boolean;
  policy: string[];
}

export interface SgcSignaturePasswordInput {
  action: SgcSignaturePasswordAction;
  password: string;
  currentPassword: string | null;
}

/** Shape check of the form (strength rules are checked on the server with the account-security policy). */
export function parseSignaturePasswordInput(raw: unknown): SgcSignaturePasswordInput {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const action = r.action;
  if (typeof action !== 'string' || !(SGC_SIGNATURE_PASSWORD_ACTIONS as readonly string[]).includes(action)) throw new SgcError('Acción inválida.');
  const password = typeof r.password === 'string' ? r.password : '';
  const confirmation = typeof r.confirmation === 'string' ? r.confirmation : '';
  if (!password) throw new SgcError('Escriba la nueva contraseña de firma.');
  if (password !== confirmation) throw new SgcError('La confirmación no coincide con la nueva contraseña de firma.');
  const currentPassword = typeof r.currentPassword === 'string' && r.currentPassword ? r.currentPassword : null;
  if (action === 'change' && !currentPassword) throw new SgcError('Escriba su contraseña de firma actual.', 401);
  if (currentPassword && currentPassword.length > 200) throw new SgcError('Contraseña inválida.', 401);
  return { action: action as SgcSignaturePasswordAction, password, currentPassword };
}

/** Is a Microsoft sign-in recent enough for a reset? */
export function isRecentLogin(authAt: number | null | undefined, now: Date): boolean {
  return typeof authAt === 'number' && now.getTime() - authAt <= SGC_SIGNATURE_PASSWORD_RECENT_LOGIN_MINUTES * 60_000 && authAt <= now.getTime() + 60_000;
}

/**
 * Why this action is not allowed (null = allowed). Only people without a SynerLink password use a
 * signature password; set and reset need the Microsoft session (reset: a recent sign-in); change
 * needs the current signature password (checked by the caller).
 */
export function signaturePasswordDenial(action: SgcSignaturePasswordAction, s: Pick<SgcSignaturePasswordStatus, 'mode' | 'configured' | 'microsoftSession' | 'recentMicrosoftLogin'>): string | null {
  if (s.mode !== 'firma') return 'Usted tiene contraseña de SynerLink: firma con ella. La contraseña de firma es para quienes ingresan con Microsoft.';
  if (action === 'set') {
    if (s.configured) return 'Ya tiene una contraseña de firma: use «Cambiar» o «Restablecer».';
    if (!s.microsoftSession) return 'Para definir la contraseña de firma ingrese a SynerLink con su cuenta de Microsoft.';
    return null;
  }
  if (!s.configured) return 'Aún no tiene contraseña de firma: defínala primero.';
  if (action === 'reset') {
    if (!s.microsoftSession || !s.recentMicrosoftLogin) {
      return `Para restablecer la contraseña de firma cierre sesión e ingrese de nuevo con Microsoft (debe haber ingresado hace menos de ${SGC_SIGNATURE_PASSWORD_RECENT_LOGIN_MINUTES} minutos).`;
    }
  }
  return null;
}
