/**
 * ACCOUNT SECURITY SETTINGS — pure definitions (no database, no `server-only`).
 *
 * Requested by Nicolás Rivera (SynerLink prod conversation 1, message 50459, 2026-12-10)
 * after the URS VIS / 21 CFR Part 11 compliance matrix: account lockout, idle timeout and a
 * complete password policy, ALL of them parametrizable from Administration -> Users -> Security.
 *
 * Single source of truth: the one-row table dbo.security_setting (id = 1). When the row (or
 * the table) is missing, DEFAULT_SECURITY_SETTINGS applies. Every change is written to
 * dbo.security_setting_audit (who, when, old -> new).
 *
 * Used by the server (NextAuth, API routes), the settings screen and the tests.
 */

export interface SecuritySettings {
  // --- Account lockout (credentials login: email/password and supplier NIT/password) ---
  /** Failed attempts per account inside the window that lock it. 0 = lockout off. */
  maxFailedAttempts: number;
  /** Sliding window (minutes) in which failures are counted, per account and per IP. */
  failureWindowMinutes: number;
  /** How long the lock lasts. 0 = until an administrator unlocks it. */
  lockoutMinutes: number;
  /** Failed attempts from one IP inside the window that rate-limit that IP. 0 = off. */
  ipMaxFailedAttempts: number;
  /** A locked account is also refused with Microsoft (Entra ID) and passkeys. */
  lockoutBlocksSso: boolean;
  /** Notify the person (email) when the account gets locked. */
  notifyUserOnLockout: boolean;
  /** Notify administrators (bell and push) when an account gets locked. */
  notifyAdminsOnLockout: boolean;

  // --- Session ---
  /** Minutes without activity before the session closes. 0 = off. */
  idleTimeoutMinutes: number;
  /** Seconds before the idle logout when the warning with "Seguir conectado" appears. */
  idleWarningSeconds: number;
  /** Maximum session length in hours, regardless of activity. 0 = off (NextAuth default, 30 days). */
  absoluteSessionHours: number;

  // --- Password policy ---
  passwordMinLength: number;
  passwordRequireUppercase: boolean;
  passwordRequireLowercase: boolean;
  passwordRequireDigit: boolean;
  passwordRequireSymbol: boolean;
  /** Days until a password expires and must be changed. 0 = never. */
  passwordExpiryDays: number;
  /** The new password cannot equal any of the last N. 0 = off. */
  passwordHistoryCount: number;
  /** A user created by an administrator must change the password on the first login. */
  forceChangeOnFirstLogin: boolean;
  /** After an administrator resets a password, the user must change it on the next login. */
  forceChangeAfterAdminReset: boolean;
}

export type SecuritySettingKey = keyof SecuritySettings;

export const DEFAULT_SECURITY_SETTINGS: Readonly<SecuritySettings> = Object.freeze({
  maxFailedAttempts: 5,
  failureWindowMinutes: 15,
  lockoutMinutes: 15,
  ipMaxFailedAttempts: 30,
  lockoutBlocksSso: false,
  notifyUserOnLockout: true,
  notifyAdminsOnLockout: true,
  idleTimeoutMinutes: 30,
  idleWarningSeconds: 60,
  absoluteSessionHours: 12,
  passwordMinLength: 8,
  passwordRequireUppercase: true,
  passwordRequireLowercase: true,
  passwordRequireDigit: true,
  passwordRequireSymbol: true,
  passwordExpiryDays: 0,
  passwordHistoryCount: 5,
  forceChangeOnFirstLogin: true,
  forceChangeAfterAdminReset: true,
});

type NumberSpec = { kind: 'number'; min: number; max: number };
type BooleanSpec = { kind: 'boolean' };

export interface SettingDefinition {
  key: SecuritySettingKey;
  /** Column in dbo.security_setting (and setting_key in the audit table). */
  column: string;
  group: 'lockout' | 'session' | 'password';
  /** UI label (Spanish). */
  label: string;
  /** UI help text (Spanish). */
  help: string;
  spec: NumberSpec | BooleanSpec;
}

/** Catalog of settings: column names, bounds and UI copy. Order = order on screen. */
export const SECURITY_SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  {
    key: 'maxFailedAttempts',
    column: 'max_failed_attempts',
    group: 'lockout',
    label: 'Intentos fallidos para bloquear',
    help: 'Intentos con contraseña incorrecta, por cuenta, dentro de la ventana. 0 desactiva el bloqueo.',
    spec: { kind: 'number', min: 0, max: 50 },
  },
  {
    key: 'failureWindowMinutes',
    column: 'failure_window_minutes',
    group: 'lockout',
    label: 'Ventana de conteo (minutos)',
    help: 'Tiempo en el que se cuentan los intentos fallidos, por cuenta y por IP.',
    spec: { kind: 'number', min: 1, max: 1440 },
  },
  {
    key: 'lockoutMinutes',
    column: 'lockout_minutes',
    group: 'lockout',
    label: 'Duración del bloqueo (minutos)',
    help: '0 = la cuenta queda bloqueada hasta que un administrador la desbloquee.',
    spec: { kind: 'number', min: 0, max: 10080 },
  },
  {
    key: 'ipMaxFailedAttempts',
    column: 'ip_max_failed_attempts',
    group: 'lockout',
    label: 'Intentos fallidos por IP',
    help: 'Intentos fallidos desde una misma IP (cualquier cuenta) dentro de la ventana. 0 desactiva el límite por IP.',
    spec: { kind: 'number', min: 0, max: 10000 },
  },
  {
    key: 'lockoutBlocksSso',
    column: 'lockout_blocks_sso',
    group: 'lockout',
    label: 'El bloqueo también impide Microsoft y biométrico',
    help: 'Apagado (recomendado): el bloqueo protege la contraseña; la persona aún puede entrar con Microsoft (Entra ID, con su propio MFA) o con su biométrico.',
    spec: { kind: 'boolean' },
  },
  {
    key: 'notifyUserOnLockout',
    column: 'notify_user_on_lockout',
    group: 'lockout',
    label: 'Avisar a la persona por correo',
    help: 'Envía un correo a la cuenta bloqueada.',
    spec: { kind: 'boolean' },
  },
  {
    key: 'notifyAdminsOnLockout',
    column: 'notify_admins_on_lockout',
    group: 'lockout',
    label: 'Avisar a los administradores',
    help: 'Notificación (campana y push) a los usuarios con rol administrador.',
    spec: { kind: 'boolean' },
  },
  {
    key: 'idleTimeoutMinutes',
    column: 'idle_timeout_minutes',
    group: 'session',
    label: 'Cierre por inactividad (minutos)',
    help: 'Sin actividad (teclado, mouse, toque) durante este tiempo, la sesión se cierra en todas las pestañas. 0 desactiva.',
    spec: { kind: 'number', min: 0, max: 1440 },
  },
  {
    key: 'idleWarningSeconds',
    column: 'idle_warning_seconds',
    group: 'session',
    label: 'Aviso antes del cierre (segundos)',
    help: 'Muestra el aviso con el botón "Seguir conectado" este tiempo antes del cierre.',
    spec: { kind: 'number', min: 10, max: 600 },
  },
  {
    key: 'absoluteSessionHours',
    column: 'absolute_session_hours',
    group: 'session',
    label: 'Duración máxima de la sesión (horas)',
    help: 'Pasado este tiempo desde el ingreso, se pide iniciar sesión otra vez aunque haya actividad. 0 desactiva.',
    spec: { kind: 'number', min: 0, max: 720 },
  },
  {
    key: 'passwordMinLength',
    column: 'password_min_length',
    group: 'password',
    label: 'Longitud mínima',
    help: 'Número mínimo de caracteres de la contraseña.',
    spec: { kind: 'number', min: 8, max: 128 },
  },
  {
    key: 'passwordRequireUppercase',
    column: 'password_require_uppercase',
    group: 'password',
    label: 'Exigir mayúscula',
    help: 'Al menos una letra mayúscula.',
    spec: { kind: 'boolean' },
  },
  {
    key: 'passwordRequireLowercase',
    column: 'password_require_lowercase',
    group: 'password',
    label: 'Exigir minúscula',
    help: 'Al menos una letra minúscula.',
    spec: { kind: 'boolean' },
  },
  {
    key: 'passwordRequireDigit',
    column: 'password_require_digit',
    group: 'password',
    label: 'Exigir número',
    help: 'Al menos un dígito.',
    spec: { kind: 'boolean' },
  },
  {
    key: 'passwordRequireSymbol',
    column: 'password_require_symbol',
    group: 'password',
    label: 'Exigir carácter especial',
    help: 'Al menos un símbolo (por ejemplo ! @ # $ %).',
    spec: { kind: 'boolean' },
  },
  {
    key: 'passwordExpiryDays',
    column: 'password_expiry_days',
    group: 'password',
    label: 'Vencimiento (días)',
    help: 'Días de vigencia de la contraseña; al vencer se pide cambiarla. 0 = no vence.',
    spec: { kind: 'number', min: 0, max: 3650 },
  },
  {
    key: 'passwordHistoryCount',
    column: 'password_history_count',
    group: 'password',
    label: 'Historial (no repetir las últimas N)',
    help: 'La nueva contraseña no puede ser igual a ninguna de las últimas N. 0 desactiva.',
    spec: { kind: 'number', min: 0, max: 24 },
  },
  {
    key: 'forceChangeOnFirstLogin',
    column: 'force_change_first_login',
    group: 'password',
    label: 'Cambio obligatorio en el primer ingreso',
    help: 'Quien recibe una contraseña al ser creado por un administrador debe cambiarla al entrar.',
    spec: { kind: 'boolean' },
  },
  {
    key: 'forceChangeAfterAdminReset',
    column: 'force_change_after_reset',
    group: 'password',
    label: 'Cambio obligatorio tras restablecimiento',
    help: 'Si un administrador restablece la contraseña, la persona debe cambiarla al entrar.',
    spec: { kind: 'boolean' },
  },
];

export const SETTING_GROUP_LABELS: Record<SettingDefinition['group'], string> = {
  lockout: 'Bloqueo de cuenta',
  session: 'Sesión',
  password: 'Política de contraseñas',
};

const DEFINITION_BY_KEY = new Map(SECURITY_SETTING_DEFINITIONS.map((d) => [d.key, d]));

export function settingDefinition(key: SecuritySettingKey): SettingDefinition {
  const def = DEFINITION_BY_KEY.get(key);
  if (!def) throw new Error(`Unknown security setting: ${String(key)}`);
  return def;
}

export class SecuritySettingsValidationError extends Error {
  constructor(public readonly errors: string[]) {
    super(errors.join(' '));
    this.name = 'SecuritySettingsValidationError';
  }
}

/**
 * Validates a partial update coming from the API. Unknown keys and wrong types are rejected
 * (never silently ignored). Returns the clean patch.
 */
export function validateSettingsPatch(input: unknown): Partial<SecuritySettings> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new SecuritySettingsValidationError(['El cuerpo debe ser un objeto con los ajustes a cambiar.']);
  }
  const errors: string[] = [];
  const patch: Partial<SecuritySettings> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const def = DEFINITION_BY_KEY.get(key as SecuritySettingKey);
    if (!def) {
      errors.push(`Ajuste desconocido: ${key}.`);
      continue;
    }
    if (def.spec.kind === 'boolean') {
      if (typeof value !== 'boolean') {
        errors.push(`${def.label}: debe ser sí o no.`);
        continue;
      }
      (patch as Record<string, unknown>)[key] = value;
    } else {
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        errors.push(`${def.label}: debe ser un número entero.`);
        continue;
      }
      if (value < def.spec.min || value > def.spec.max) {
        errors.push(`${def.label}: debe estar entre ${def.spec.min} y ${def.spec.max}.`);
        continue;
      }
      (patch as Record<string, unknown>)[key] = value;
    }
  }
  if (errors.length) throw new SecuritySettingsValidationError(errors);
  return patch;
}

/** Cross-field rules on the merged result (for example, the warning must fit in the idle time). */
export function validateMergedSettings(settings: SecuritySettings): void {
  const errors: string[] = [];
  if (settings.idleTimeoutMinutes > 0 && settings.idleWarningSeconds >= settings.idleTimeoutMinutes * 60) {
    errors.push('El aviso antes del cierre debe ser menor que el tiempo de inactividad.');
  }
  if (
    settings.absoluteSessionHours > 0 &&
    settings.idleTimeoutMinutes > 0 &&
    settings.idleTimeoutMinutes > settings.absoluteSessionHours * 60
  ) {
    errors.push('El cierre por inactividad no puede ser mayor que la duración máxima de la sesión.');
  }
  if (errors.length) throw new SecuritySettingsValidationError(errors);
}

export interface SettingChange {
  key: SecuritySettingKey;
  column: string;
  oldValue: string;
  newValue: string;
}

export function formatSettingValue(value: number | boolean): string {
  return typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value);
}

/** Only the settings that really change (one audit row each). */
export function diffSettings(current: SecuritySettings, patch: Partial<SecuritySettings>): SettingChange[] {
  const changes: SettingChange[] = [];
  for (const def of SECURITY_SETTING_DEFINITIONS) {
    if (!(def.key in patch)) continue;
    const next = patch[def.key];
    if (next === undefined || next === current[def.key]) continue;
    changes.push({
      key: def.key,
      column: def.column,
      oldValue: formatSettingValue(current[def.key]),
      newValue: formatSettingValue(next),
    });
  }
  return changes;
}

/** Builds settings from a database row (snake_case columns); missing or invalid values fall back to the default. */
export function settingsFromRow(row: Record<string, unknown> | null | undefined): SecuritySettings {
  const out: SecuritySettings = { ...DEFAULT_SECURITY_SETTINGS };
  if (!row) return out;
  for (const def of SECURITY_SETTING_DEFINITIONS) {
    const raw = row[def.column];
    if (raw === null || raw === undefined) continue;
    if (def.spec.kind === 'boolean') {
      if (typeof raw === 'boolean') (out as unknown as Record<string, unknown>)[def.key] = raw;
      else if (raw === 0 || raw === 1) (out as unknown as Record<string, unknown>)[def.key] = raw === 1;
    } else {
      const n = typeof raw === 'number' ? raw : Number(raw);
      if (Number.isInteger(n) && n >= def.spec.min && n <= def.spec.max) {
        (out as unknown as Record<string, unknown>)[def.key] = n;
      }
    }
  }
  return out;
}

/** Converts a settings patch to column values for the database. */
export function patchToColumns(patch: Partial<SecuritySettings>): Record<string, number | boolean> {
  const out: Record<string, number | boolean> = {};
  for (const def of SECURITY_SETTING_DEFINITIONS) {
    const value = patch[def.key];
    if (value !== undefined) out[def.column] = value;
  }
  return out;
}
