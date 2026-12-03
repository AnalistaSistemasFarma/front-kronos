import 'server-only';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * Audio chunks of «Grabar reunión» on the SERVER DISK (2026-12-03).
 *
 * Why disk and not OneDrive: a 3 h meeting is ~360 chunks of 30 s; uploading each one to Graph adds
 * latency and failure points while the person is in the meeting, and the worker would need 360
 * downloads. The disk is local, fast and the audio never leaves the company. The transcript (small)
 * is what travels to the thread as an attachment (OneDrive, like any chat attachment).
 *
 *   MEETING_RECORDING_DIR   absolute folder (default: <home>/synerlink-meeting-recordings). Both
 *                           blue/green colors run as the same user, so they share the default folder.
 *
 * Layout: <dir>/<id_recording>/<segment 3 digits>-<seq 5 digits>.part
 * The bytes are written to a temp name and renamed, so a cut request never leaves half a chunk.
 */

export function recordingsRoot(env: Record<string, string | undefined> = process.env): string {
  const configured = String(env.MEETING_RECORDING_DIR ?? '').trim();
  return configured && path.isAbsolute(configured) ? configured : path.join(os.homedir(), 'synerlink-meeting-recordings');
}

function recordingDir(idRecording: number): string {
  if (!Number.isInteger(idRecording) || idRecording <= 0) throw new Error('invalid recording id');
  return path.join(recordingsRoot(), String(idRecording));
}

export function chunkFileName(segment: number, seq: number): string {
  return `${String(segment).padStart(3, '0')}-${String(seq).padStart(5, '0')}.part`;
}

export async function writeChunk(idRecording: number, segment: number, seq: number, bytes: Uint8Array): Promise<void> {
  const dir = recordingDir(idRecording);
  await mkdir(dir, { recursive: true });
  const final = path.join(dir, chunkFileName(segment, seq));
  const tmp = `${final}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, bytes);
  await rename(tmp, final);
}

/** Chunk files of one segment, in order (only the ones on disk). */
export async function segmentFiles(idRecording: number, segment: number): Promise<string[]> {
  const dir = recordingDir(idRecording);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const prefix = `${String(segment).padStart(3, '0')}-`;
  return names
    .filter((n) => n.startsWith(prefix) && n.endsWith('.part'))
    .sort()
    .map((n) => path.join(dir, n));
}

/** Concatenated stream of one segment (one playable WebM/MP4 file). */
export async function segmentStream(idRecording: number, segment: number): Promise<{ stream: ReadableStream<Uint8Array>; size: number } | null> {
  const files = await segmentFiles(idRecording, segment);
  if (files.length === 0) return null;
  let size = 0;
  for (const f of files) size += (await stat(f)).size;
  let index = 0;
  let current: AsyncIterator<Buffer> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        if (!current) {
          if (index >= files.length) {
            controller.close();
            return;
          }
          current = (createReadStream(files[index++]) as unknown as AsyncIterable<Buffer>)[Symbol.asyncIterator]();
        }
        const next = await current.next();
        if (next.done) {
          current = null;
          continue;
        }
        controller.enqueue(new Uint8Array(next.value));
        return;
      }
    },
  });
  return { stream, size };
}

export async function deleteRecordingAudio(idRecording: number): Promise<void> {
  await rm(recordingDir(idRecording), { recursive: true, force: true });
}
