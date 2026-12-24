/**
 * Does a recording have sound? (2026-12-23) Reads a 16-bit mono 16 kHz WAV (what the worker makes with
 * ffmpeg) in 100 ms windows. A few clicks in an otherwise dead track do not count as sound.
 */
import { createReadStream } from 'node:fs';

const SAMPLE_RATE = 16_000;
const WINDOW_SAMPLES = SAMPLE_RATE / 10;
/** -54 dBFS, the same limit the browser uses to warn that a source is silent. */
const SOUND_PEAK = Math.round(0.002 * 32_768);
const MIN_AUDIBLE_SECONDS = 1;

/** Seconds of the file with a peak above the limit. */
export async function audibleSeconds(file) {
  let windows = 0;
  let peak = 0;
  let count = 0;
  let carry = null;
  let skip = 44; // WAV header; a longer one only adds a few milliseconds of low noise.
  for await (const part of createReadStream(file, { highWaterMark: 1 << 20 })) {
    let bytes = carry ? Buffer.concat([carry, part]) : part;
    if (skip > 0) {
      const n = Math.min(skip, bytes.length);
      bytes = bytes.subarray(n);
      skip -= n;
    }
    const usable = bytes.length - (bytes.length % 2);
    for (let i = 0; i < usable; i += 2) {
      const v = Math.abs(bytes.readInt16LE(i));
      if (v > peak) peak = v;
      count += 1;
      if (count === WINDOW_SAMPLES) {
        if (peak >= SOUND_PEAK) windows += 1;
        peak = 0;
        count = 0;
      }
    }
    carry = usable < bytes.length ? Buffer.from(bytes.subarray(usable)) : null;
  }
  return windows / 10;
}

/** Very short recordings only need a third of their length with sound. */
export function isAudible(seconds, duration) {
  return seconds >= Math.min(MIN_AUDIBLE_SECONDS, duration / 3) && seconds > 0;
}
