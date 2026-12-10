/**
 * PASSWORD POLICY — pure rules (no database): validation against the settings, the text shown
 * next to the password fields, expiry, and when a change is required.
 */
import type { SecuritySettings } from './settings';

export type PasswordPolicy = Pick<
  SecuritySettings,
  | 'passwordMinLength'
  | 'passwordRequireUppercase'
  | 'passwordRequireLowercase'
  | 'passwordRequireDigit'
  | 'passwordRequireSymbol'
  | 'passwordExpiryDays'
  | 'passwordHistoryCount'
>;

/** bcrypt only uses the first 72 bytes: longer passwords would give a false sense of strength. */
export const PASSWORD_MAX_BYTES = 72;

const SYMBOL = /[^A-Za-z0-9\s]/;

/** Spanish list of the broken rules (empty = valid). */
export function validatePassword(password: unknown, policy: PasswordPolicy): string[] {
  if (typeof password !== 'string' || password.length === 0) return ['La contraseña es obligatoria.'];
  const errors: string[] = [];
  if (password.length < policy.passwordMinLength) errors.push(`Debe tener al menos ${policy.passwordMinLength} caracteres.`);
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) errors.push(`No puede superar ${PASSWORD_MAX_BYTES} caracteres.`);
  if (policy.passwordRequireUppercase && !/[A-ZÁÉÍÓÚÑÜ]/.test(password)) errors.push('Debe incluir al menos una letra mayúscula.');
  if (policy.passwordRequireLowercase && !/[a-záéíóúñü]/.test(password)) errors.push('Debe incluir al menos una letra minúscula.');
  if (policy.passwordRequireDigit && !/\d/.test(password)) errors.push('Debe incluir al menos un número.');
  if (policy.passwordRequireSymbol && !SYMBOL.test(password)) errors.push('Debe incluir al menos un carácter especial (por ejemplo ! @ # $ %).');
  if (/^\s|\s$/.test(password)) errors.push('No puede empezar ni terminar con espacios.');
  return errors;
}

/** Rules as short Spanish lines for the forms. */
export function describePasswordPolicy(policy: PasswordPolicy): string[] {
  const lines = [`Mínimo ${policy.passwordMinLength} caracteres.`];
  if (policy.passwordRequireUppercase) lines.push('Al menos una mayúscula.');
  if (policy.passwordRequireLowercase) lines.push('Al menos una minúscula.');
  if (policy.passwordRequireDigit) lines.push('Al menos un número.');
  if (policy.passwordRequireSymbol) lines.push('Al menos un carácter especial.');
  if (policy.passwordHistoryCount > 0) {
    lines.push(
      policy.passwordHistoryCount === 1
        ? 'No puede repetir la contraseña actual.'
        : `No puede repetir ninguna de sus últimas ${policy.passwordHistoryCount} contraseñas.`
    );
  }
  if (policy.passwordExpiryDays > 0) lines.push(`Vence cada ${policy.passwordExpiryDays} días.`);
  return lines;
}

export function passwordPolicyFromSettings(settings: SecuritySettings): PasswordPolicy {
  return {
    passwordMinLength: settings.passwordMinLength,
    passwordRequireUppercase: settings.passwordRequireUppercase,
    passwordRequireLowercase: settings.passwordRequireLowercase,
    passwordRequireDigit: settings.passwordRequireDigit,
    passwordRequireSymbol: settings.passwordRequireSymbol,
    passwordExpiryDays: settings.passwordExpiryDays,
    passwordHistoryCount: settings.passwordHistoryCount,
  };
}

export type PasswordChangeReason = 'first_login' | 'admin_reset' | 'expired';

export interface CredentialState {
  passwordChangedAt: Date | null;
  mustChangePassword: boolean;
  mustChangeReason: string | null;
}

/**
 * Is a password change required at a password login? The explicit flag wins (first login or
 * admin reset), then the expiry. No state or no change date = the expiry clock has not started.
 */
export function passwordChangeRequirement(
  state: CredentialState | null,
  settings: Pick<SecuritySettings, 'passwordExpiryDays'>,
  now: Date
): PasswordChangeReason | null {
  if (!state) return null;
  if (state.mustChangePassword) return state.mustChangeReason === 'first_login' ? 'first_login' : 'admin_reset';
  if (settings.passwordExpiryDays > 0 && state.passwordChangedAt) {
    const expires = state.passwordChangedAt.getTime() + settings.passwordExpiryDays * 86_400_000;
    if (now.getTime() >= expires) return 'expired';
  }
  return null;
}

export function passwordChangeReasonMessage(reason: PasswordChangeReason | string | null | undefined): string {
  if (reason === 'first_login') return 'Es su primer ingreso: por seguridad, cambie la contraseña que le asignaron.';
  if (reason === 'admin_reset') return 'Un administrador restableció su contraseña: por seguridad, defina una nueva.';
  if (reason === 'expired') return 'Su contraseña venció: defina una nueva para continuar.';
  return 'Debe cambiar su contraseña para continuar.';
}

/** Which admin action sets the forced change flag (null = no forced change). */
export function forcedChangeAfter(
  action: 'admin_create' | 'admin_reset' | 'self_change',
  settings: Pick<SecuritySettings, 'forceChangeOnFirstLogin' | 'forceChangeAfterAdminReset'>
): 'first_login' | 'admin_reset' | null {
  if (action === 'admin_create' && settings.forceChangeOnFirstLogin) return 'first_login';
  if (action === 'admin_reset' && settings.forceChangeAfterAdminReset) return 'admin_reset';
  return null;
}

/** Paths a user with a pending forced change can still use (everything else is blocked). */
export const PASSWORD_CHANGE_PAGE = '/change-password';
const ALLOWED_API_PREFIXES = ['/api/auth/', '/api/profile/change-password', '/api/account-security/password-policy'];

export function allowedDuringForcedChange(pathname: string): boolean {
  if (pathname === PASSWORD_CHANGE_PAGE) return true;
  return ALLOWED_API_PREFIXES.some((p) => pathname === p.replace(/\/$/, '') || pathname.startsWith(p));
}
