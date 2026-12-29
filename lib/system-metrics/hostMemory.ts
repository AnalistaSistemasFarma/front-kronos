import os from 'node:os';

/**
 * Memory of this server that programs can still get, in bytes.
 *
 * On macOS `os.freemem()` counts only the pages that nobody uses. The system fills the rest with
 * file cache that it gives back on demand, so a healthy Mac looked 95 % full. There,
 * `process.availableMemory()` also counts those inactive pages. Windows and Linux keep
 * `os.freemem()`.
 */
export function availableHostMemory(platform: NodeJS.Platform = process.platform): number {
  if (platform !== 'darwin' || typeof process.availableMemory !== 'function') return os.freemem();
  const available = process.availableMemory();
  return Number.isFinite(available) && available > 0 ? Math.min(available, os.totalmem()) : os.freemem();
}
