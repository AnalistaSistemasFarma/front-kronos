import { readFile, stat } from 'node:fs/promises';

/**
 * Planned switches of the site on THIS server (an installation that starts a new process and
 * stops the old one). The installer adds one line per switch to a local file: a UTC time such
 * as 2026-12-29T00:38:10Z. SYSTEM_ALERTS_PLANNED_SWITCH_FILE is the path of that file.
 *
 * It fails open: without the variable, or when the file cannot be read, there are no planned
 * switches and every restart alerts. The same applies to each line that is not a valid time, is
 * in the future or is older than the window that the early warnings look at.
 */

const MINUTE = 60_000;
const MAX_AGE_MS = 75 * MINUTE;
const MAX_FILE_BYTES = 64 * 1024;
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export function parsePlannedSwitches(text: string, now: Date): number[] {
  const nowMs = now.getTime();
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => UTC_TIME.test(line))
    .map((line) => Date.parse(line))
    .filter((at) => Number.isFinite(at) && at <= nowMs && at >= nowMs - MAX_AGE_MS)
    .sort((a, b) => a - b);
}

export async function readPlannedSwitches(
  now: Date,
  file: string | undefined = process.env.SYSTEM_ALERTS_PLANNED_SWITCH_FILE
): Promise<number[]> {
  const path = file?.trim();
  if (!path) return [];
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > MAX_FILE_BYTES) return [];
    return parsePlannedSwitches(await readFile(path, 'utf8'), now);
  } catch {
    return [];
  }
}
