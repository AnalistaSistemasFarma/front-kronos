import 'server-only';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findGoogleFont } from './fontCatalog';
import { FONT_SAMPLE_TEXT } from './fontPaint';
import { weightsFromMask, type FontRow } from './fontWeights';

/**
 * Files of the Google Fonts families that people pick, served by SynerLink (2026-12-30).
 *
 * The browser never talks to Google. The server downloads a file the first time somebody needs
 * it, checks it and keeps it on its disk; the repository only has the list of names. The caller
 * sends a family of the allow list and a file name of a closed set, never a URL.
 *
 *   FONT_CACHE_DIR   absolute folder (default: <home>/synerlink-font-cache). Both blue/green
 *                    colors run as the same user, so they share it. It can be deleted at any time.
 */

const CSS_HOST = 'https://fonts.googleapis.com/css2';
const FILE_HOST = 'https://fonts.gstatic.com/';
/** Google picks the format by browser: this one receives woff2. */
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const MAX_CSS_BYTES = 256 * 1024;
const MAX_FONT_BYTES = 512 * 1024;
const TIMEOUT_MS = 8000;
const MAX_DOWNLOADS = 6;
/** Downloads in line. One page of the list asks for 30 samples. */
const MAX_WAITING = 120;
const RETRY_AFTER_MS = 10_000;

export function fontCacheRoot(env: Record<string, string | undefined> = process.env): string {
  const configured = String(env.FONT_CACHE_DIR ?? '').trim();
  return configured && path.isAbsolute(configured) ? configured : path.join(os.homedir(), 'synerlink-font-cache');
}

/** Files a family has: `variable` or one per weight, and `sample` (only the letters of the list). */
export function fontFilesOf(row: FontRow): string[] {
  return ['sample', ...(row[2] ? ['variable'] : weightsFromMask(row[3]).map(String))];
}

export function stylesheetUrl(row: FontRow, file: string): string {
  const family = row[0].replace(/ /g, '+');
  if (file === 'sample') return `${CSS_HOST}?family=${family}&text=${encodeURIComponent(FONT_SAMPLE_TEXT)}`;
  const weights = weightsFromMask(row[3]);
  return `${CSS_HOST}?family=${family}:wght@${file === 'variable' ? `${weights[0]}..${weights[weights.length - 1]}` : file}`;
}

/** Address of the latin file in Google's stylesheet. Any other host is refused. */
export function fontUrlFromStylesheet(css: string, file: string): string {
  // A sample has one block with no name; the rest have one named block per alphabet.
  const block = file === 'sample' ? css : css.split('/* latin */')[1]?.split('/*')[0];
  const url = /src:\s*url\((https:\/\/[^)\s'"]+)\)\s*format\('woff2'\)/.exec(block ?? '')?.[1];
  if (!url?.startsWith(FILE_HOST)) throw new Error('font address not found');
  return url;
}

async function download(url: string, type: RegExp, maxBytes: number): Promise<Buffer> {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok || !response.body) throw new Error(`font service answered ${response.status}`);
  if (!type.test(response.headers.get('content-type') ?? '')) throw new Error('unexpected content type');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new Error('font file too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const isWoff2 = (bytes: Buffer) => bytes.length > 48 && bytes.toString('latin1', 0, 4) === 'wOF2';

let running = 0;
const waiting: (() => void)[] = [];
class QueueFull extends Error {}

async function withSlot<T>(job: () => Promise<T>): Promise<T> {
  if (waiting.length >= MAX_WAITING) throw new QueueFull('too many font downloads in line');
  if (running >= MAX_DOWNLOADS) await new Promise<void>((resolve) => waiting.push(resolve));
  else running += 1;
  try {
    return await job();
  } finally {
    // The slot goes straight to the next one in line.
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

async function fetchAndStore(row: FontRow, file: string, target: string): Promise<Buffer> {
  const css = await download(stylesheetUrl(row, file), /^text\/css/, MAX_CSS_BYTES);
  const bytes = await download(fontUrlFromStylesheet(css.toString('utf8'), file), /^font\/woff2/, MAX_FONT_BYTES);
  if (!isWoff2(bytes)) throw new Error('not a woff2 file');
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(temporary, bytes);
    await rename(temporary, target);
  } catch (error) {
    // A full disk must not leave the person without the font: serve it and try to keep it next time.
    console.error('[ui-fonts] could not store the file', error);
    await rm(temporary, { force: true }).catch(() => undefined);
  }
  return bytes;
}

const pending = new Map<string, Promise<Buffer>>();
const failedAt = new Map<string, number>();

/** Bytes of a font file. Null when the family or the file is not in the list; throws when Google fails. */
export async function readUiFont(family: string, file: string): Promise<Buffer | null> {
  const row = findGoogleFont(family);
  if (!row || !fontFilesOf(row).includes(file)) return null;
  const id = `${row[0].replace(/ /g, '-')}/${file}`;
  const target = path.join(fontCacheRoot(), `${id}.woff2`);
  const stored = await readFile(target).catch(() => null);
  if (stored && isWoff2(stored)) return stored;

  const current = pending.get(id);
  if (current) return current;
  if (Date.now() - (failedAt.get(id) ?? 0) < RETRY_AFTER_MS) throw new Error('font service failed a moment ago');
  const job = withSlot(() => fetchAndStore(row, file, target))
    .then(
      (bytes) => {
        failedAt.delete(id);
        return bytes;
      },
      (error) => {
        // A full line is not a failure of this font: it can be asked for again at once.
        if (!(error instanceof QueueFull)) failedAt.set(id, Date.now());
        throw error;
      }
    )
    .finally(() => pending.delete(id));
  pending.set(id, job);
  return job;
}
