import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { audibleSeconds, isAudible } from '../../../scripts/meeting-transcriber/silence.mjs';
import { estimateRecordedMs, isSilentTranscript, silentRecordingNotice } from '../rules';

let dir = '';
beforeAll(async () => void (dir = await mkdtemp(path.join(os.tmpdir(), 'silence-'))));
afterAll(async () => rm(dir, { recursive: true, force: true }));

async function wav(name: string, seconds: number, sample: (i: number) => number) {
  const data = Buffer.alloc(44 + seconds * 16_000 * 2);
  for (let i = 0; i < seconds * 16_000; i += 1) data.writeInt16LE(sample(i), 44 + i * 2);
  const file = path.join(dir, `${name}.wav`);
  await writeFile(file, data);
  return file;
}

describe('sound in the audio (worker)', () => {
  it('digital silence, noise floor and isolated clicks are not sound; speech level is', async () => {
    expect(await audibleSeconds(await wav('zero', 60, () => 0))).toBe(0);
    expect(await audibleSeconds(await wav('floor', 60, (i) => (i % 2 ? 12 : -12)))).toBe(0);
    const clicks = await audibleSeconds(await wav('clicks', 60, (i) => (i % (16_000 * 20) === 5 ? 4000 : 0)));
    expect(clicks).toBeCloseTo(0.3);
    expect(isAudible(clicks, 60)).toBe(false);
    const speech = await audibleSeconds(await wav('speech', 60, (i) => (i > 16_000 * 40 ? Math.round(3000 * Math.sin(i / 10)) : 0)));
    expect(speech).toBeCloseTo(20, 0);
    expect(isAudible(speech, 60)).toBe(true);
  });
});

describe('silent transcripts (server)', () => {
  const lines = (...texts: string[]) => texts.map((text, i) => ({ start: i * 30, end: i * 30 + 30, text }));
  it('recognizes what Whisper repeats on silence and keeps real transcripts', () => {
    expect(isSilentTranscript('', [])).toBe(true);
    expect(isSilentTranscript('Gracias. Gracias. ¡Gracias!', lines('Gracias.', 'Gracias.', '¡Gracias!'))).toBe(true);
    expect(isSilentTranscript('x', lines('Gracias.', 'Gracias.', 'Empezamos con compras.'))).toBe(false);
    expect(isSilentTranscript('Gracias.', lines('Gracias.'))).toBe(false);
  });
  it('the notice names the recording and its length', () => {
    expect(silentRecordingNotice('Comité', 65_000)).toMatch(/No se captó sonido en la grabación Comité\*\* \(01:05\)/);
  });
});

describe('recorded time from the server data', () => {
  it('counts chunks, not the time a page was closed', () => {
    const started_at = new Date('2026-12-23T14:30:00Z');
    expect(estimateRecordedMs({ chunk_count: 53, started_at, last_chunk_at: new Date('2026-12-23T15:01:31Z') }, new Date())).toBe(1_590_000);
    expect(estimateRecordedMs({ chunk_count: 1, started_at, last_chunk_at: new Date('2026-12-23T14:30:05Z') }, new Date())).toBe(30_000);
  });
});
