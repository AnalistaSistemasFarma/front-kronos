/**
 * "Editar con IA" (2026-12-10, Nicolás Rivera, SynerLink conv 6 msgs 1751–1755): pure helpers of the
 * live edit mode of "Mis tableros". Shared by the page (browser) and the API (server); no I/O here.
 *
 *   - blockSpecKey: stable fingerprint of one data block's DEFINITION (not its data), so the page can
 *     tell which blocks an agent changed between two versions and highlight only those.
 *   - changedBlockIds: blocks of the new version whose fingerprint did not exist in the old one.
 *   - versionChanged: the polling diff (a new current version appeared).
 *   - previousVersion / canUndo: "Deshacer" moves current_version_id to the version right before it.
 */
import type { PageSourceNode } from './definition';

/** JSON with sorted object keys (stable across key order). */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** 32-bit FNV-1a as 8 hex chars (a fingerprint, not a security hash). */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Fingerprint of a block definition: view, source, params, title, chart type and hint. */
export function blockSpecKey(node: Pick<PageSourceNode, 'view' | 'source' | 'params' | 'title' | 'chartType' | 'hint'>): string {
  return fnv1a(
    stableJson({ view: node.view, source: node.source, params: node.params ?? {}, title: node.title, chartType: node.chartType, hint: node.hint })
  );
}

export interface BlockFingerprint {
  id: number;
  specKey?: string;
}

/**
 * Ids of the blocks of `next` whose definition is new or changed compared with `prev`.
 * Matching is by fingerprint, not by position: a block inserted at the top does not make every
 * block below it "changed". Without a previous version nothing is highlighted.
 */
export function changedBlockIds(prev: readonly BlockFingerprint[] | null, next: readonly BlockFingerprint[]): number[] {
  if (!prev) return [];
  const before = new Map<string, number>();
  for (const b of prev) if (b.specKey) before.set(b.specKey, (before.get(b.specKey) ?? 0) + 1);
  const out: number[] = [];
  for (const b of next) {
    if (!b.specKey) continue;
    const left = before.get(b.specKey) ?? 0;
    if (left > 0) before.set(b.specKey, left - 1);
    else out.push(b.id);
  }
  return out;
}

export interface VersionInfo {
  /** generated_page.current_version_id */
  currentVersionId: number | null;
  /** Version number of the current version. */
  version: number | null;
  /** Agent that created the current version (created_by_agent), or null if a person did. */
  createdByAgent: string | null;
  createdAt: string | null;
}

/** The polling diff: true when a DIFFERENT current version appeared (also after an undo). */
export function versionChanged(prev: VersionInfo | null, next: VersionInfo | null): boolean {
  if (!prev || !next) return false;
  return prev.currentVersionId !== next.currentVersionId;
}

export interface VersionRow {
  idVersion: number;
  version: number;
}

/** The version right before the current one (by version number), or null when there is none. */
export function previousVersion<T extends VersionRow>(versions: readonly T[], currentVersionId: number | null): T | null {
  const current = versions.find((v) => v.idVersion === currentVersionId);
  if (!current) return null;
  let best: T | null = null;
  for (const v of versions) if (v.version < current.version && (!best || v.version > best.version)) best = v;
  return best;
}

/** Only the owner of an active page restores versions. */
export function canRestoreVersion(page: { ownerUserId: string; status: string } | null, userId: string): boolean {
  return Boolean(page && page.status === 'active' && page.ownerUserId === userId);
}

/** Text of the chip on a changed block: "Orus acaba de cambiar esto". */
export function changedChipText(agentName: string | null): string {
  return agentName ? `${agentName} acaba de cambiar esto` : 'Este bloque acaba de cambiar';
}
