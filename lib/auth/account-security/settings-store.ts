/**
 * ACCOUNT SECURITY SETTINGS — database access (dbo.security_setting and its audit).
 *
 * Reads are cached for a few seconds: the NextAuth callbacks run on every request. A failure
 * (table missing before the manual script, database down) falls back to the defaults and
 * never breaks the login; it is logged at most once per minute.
 */
import 'server-only';
import { prisma } from '../../prisma';
import {
  DEFAULT_SECURITY_SETTINGS,
  diffSettings,
  patchToColumns,
  settingsFromRow,
  validateMergedSettings,
  type SecuritySettings,
  type SettingChange,
} from './settings';

const CACHE_TTL_MS = 30_000;
let cache: { value: SecuritySettings; at: number } | null = null;
let lastErrorLogAt = 0;

function logReadError(error: unknown) {
  const now = Date.now();
  if (now - lastErrorLogAt < 60_000) return;
  lastErrorLogAt = now;
  console.error(
    '[account-security] Could not read dbo.security_setting; using the defaults:',
    error instanceof Error ? error.message : error
  );
}

export function invalidateSecuritySettingsCache(): void {
  cache = null;
}

/** Current settings (cached up to 30 s). Never throws. */
export async function getSecuritySettings(options: { fresh?: boolean } = {}): Promise<SecuritySettings> {
  if (!options.fresh && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  try {
    const row = await prisma.securitySetting.findUnique({ where: { id: 1 } });
    const value = settingsFromRow(row as unknown as Record<string, unknown> | null);
    cache = { value, at: Date.now() };
    return value;
  } catch (error) {
    logReadError(error);
    const value = { ...DEFAULT_SECURITY_SETTINGS };
    // Short cache on error too, so a missing table does not cost one query per request.
    cache = { value, at: Date.now() };
    return value;
  }
}

export interface SettingsUpdateResult {
  settings: SecuritySettings;
  changes: SettingChange[];
}

/**
 * Applies a validated patch: merges, checks the cross-field rules, writes the row and ONE audit
 * row per changed setting, all in the same transaction (both or nothing).
 */
export async function updateSecuritySettings(
  patch: Partial<SecuritySettings>,
  actorEmail: string,
  clientIp: string | null
): Promise<SettingsUpdateResult> {
  const result = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Record<string, unknown>[]>`
      SELECT * FROM [dbo].[security_setting] WITH (UPDLOCK, HOLDLOCK) WHERE id = 1
    `;
    const current = settingsFromRow(rows[0] ?? null);
    const merged: SecuritySettings = { ...current, ...patch };
    validateMergedSettings(merged);
    const changes = diffSettings(current, patch);
    if (changes.length === 0) return { settings: current, changes };

    const columns = patchToColumns(Object.fromEntries(changes.map((c) => [c.key, merged[c.key]])) as Partial<SecuritySettings>);
    const actor = actorEmail.trim().toLowerCase().slice(0, 320);
    await tx.securitySetting.upsert({
      where: { id: 1 },
      // On create, the current (default) values are stored together with the change.
      create: { id: 1, ...patchToColumns(merged), updated_by: actor, updated_at: new Date() },
      update: { ...columns, updated_by: actor, updated_at: new Date() },
    });
    await tx.securitySettingAudit.createMany({
      data: changes.map((c) => ({
        setting_key: c.column,
        old_value: c.oldValue,
        new_value: c.newValue,
        changed_by: actor,
        client_ip: clientIp ? clientIp.slice(0, 64) : null,
      })),
    });
    return { settings: merged, changes };
  });
  invalidateSecuritySettingsCache();
  return result;
}

export interface SettingsAuditEntry {
  id: number;
  settingKey: string;
  oldValue: string | null;
  newValue: string | null;
  changedBy: string;
  changedAt: string;
  clientIp: string | null;
}

export async function listSecuritySettingsAudit(limit = 100): Promise<SettingsAuditEntry[]> {
  const rows = await prisma.securitySettingAudit.findMany({
    orderBy: [{ changed_at: 'desc' }, { id: 'desc' }],
    take: Math.min(Math.max(limit, 1), 500),
  });
  return rows.map((r) => ({
    id: r.id,
    settingKey: r.setting_key,
    oldValue: r.old_value,
    newValue: r.new_value,
    changedBy: r.changed_by,
    changedAt: r.changed_at.toISOString(),
    clientIp: r.client_ip,
  }));
}
