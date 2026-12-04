#!/usr/bin/env node
/**
 * «Grabar reunión» — self-hosted transcription WORKER (2026-12-03). PULL model: it polls SynerLink over
 * HTTPS for pending recordings, downloads the audio, transcribes it on THIS machine with Whisper and
 * posts the transcript back. No inbound port, no third party: the audio never leaves the company.
 *
 * Engines (both local):
 *   whisperkit  `whisperkit-cli` (Apple Silicon, Neural Engine) — default on the fleet Macs.
 *   whispercpp  `whisper-cli` from whisper.cpp with a ggml model file.
 * Needs `ffmpeg` (WebM/MP4 → 16 kHz mono WAV) and Node >= 18. No npm dependencies.
 *
 * Configuration: environment, or a KEY=VALUE file passed with --env <file> (chmod 600; never commit it).
 *   SYNERLINK_URL              https://… base URL of SynerLink (PRUEBAS or production)
 *   MEETING_TRANSCRIBER_TOKEN  shared secret, the same as the server's .env (never printed)
 *   WORKER_ID                  name of this worker (default: hostname)
 *   ENGINE                     whisperkit | whispercpp (default whisperkit)
 *   WHISPERKIT_BIN             default /opt/homebrew/bin/whisperkit-cli
 *   WHISPERKIT_MODEL           default large-v3-v20240930_turbo
 *   WHISPERKIT_MODEL_DIR       folder with the downloaded CoreML models (optional)
 *   WHISPERCPP_BIN             default /opt/homebrew/bin/whisper-cli
 *   WHISPERCPP_MODEL           path to ggml-*.bin (required with ENGINE=whispercpp)
 *   FFMPEG_BIN / FFPROBE_BIN   default /opt/homebrew/bin/ffmpeg|ffprobe
 *   POLL_MS                    default 20000
 *   WORK_DIR                   temp folder (default <tmp>/meeting-transcriber); cleaned after each job
 *   PROMPT                     vocabulary hint (whisper.cpp only; it breaks whisperkit-cli output)
 *
 * Usage:  node worker.mjs --env ~/.horus/meeting-transcriber.env [--once]
 */
import { spawn } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const once = args.includes('--once');
const envIdx = args.indexOf('--env');

async function loadEnvFile(file) {
  const text = await readFile(file, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
if (envIdx >= 0 && args[envIdx + 1]) await loadEnvFile(args[envIdx + 1]);

const cfg = {
  url: String(process.env.SYNERLINK_URL ?? '').replace(/\/+$/, ''),
  token: String(process.env.MEETING_TRANSCRIBER_TOKEN ?? ''),
  workerId: (process.env.WORKER_ID || os.hostname()).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 100),
  engine: process.env.ENGINE === 'whispercpp' ? 'whispercpp' : 'whisperkit',
  whisperkitBin: process.env.WHISPERKIT_BIN || '/opt/homebrew/bin/whisperkit-cli',
  whisperkitModel: process.env.WHISPERKIT_MODEL || 'large-v3-v20240930_turbo',
  whisperkitModelDir: process.env.WHISPERKIT_MODEL_DIR || '',
  whispercppBin: process.env.WHISPERCPP_BIN || '/opt/homebrew/bin/whisper-cli',
  whispercppModel: process.env.WHISPERCPP_MODEL || '',
  ffmpeg: process.env.FFMPEG_BIN || '/opt/homebrew/bin/ffmpeg',
  ffprobe: process.env.FFPROBE_BIN || '/opt/homebrew/bin/ffprobe',
  pollMs: Math.max(5000, Number(process.env.POLL_MS) || 20000),
  workDir: process.env.WORK_DIR || path.join(os.tmpdir(), 'meeting-transcriber'),
  prompt: process.env.PROMPT || 'Reunión de trabajo en español de Colombia. SynerLink, SAP, SAPSEND, Kronos, OneLATAM, Farmalogica, Abamia, Meditrack, Kelab, GSS.',
};

function log(...parts) {
  console.log(new Date().toISOString(), `[${cfg.workerId}]`, ...parts);
}

if (!/^https?:\/\//.test(cfg.url) || cfg.token.length < 32) {
  log('Falta SYNERLINK_URL o MEETING_TRANSCRIBER_TOKEN (>= 32 caracteres). Saliendo.');
  process.exit(2);
}

const headers = { Authorization: `Bearer ${cfg.token}`, 'X-Worker-Id': cfg.workerId };

function run(cmd, argv, { timeoutMs = 4 * 60 * 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, argv, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d.toString()).length > 2e6 && (out = out.slice(-1e6)));
    child.stderr.on('data', (d) => (err += d.toString()).length > 2e6 && (err = err.slice(-1e6)));
    const t = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.on('error', (e) => {
      clearTimeout(t);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(t);
      if (code === 0) resolve({ out, err });
      else reject(new Error(`${path.basename(cmd)} terminó con código ${code}: ${err.slice(-400)}`));
    });
  });
}

async function api(method, p, body) {
  const res = await fetch(`${cfg.url}${p}`, {
    method,
    headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${p} → HTTP ${res.status} ${data.error ?? ''}`);
  return data;
}

async function download(id, segment, file) {
  const res = await fetch(`${cfg.url}/api/meeting-recordings/worker/${id}/audio?segment=${segment}`, { headers });
  if (!res.ok) throw new Error(`audio del segmento ${segment} → HTTP ${res.status}`);
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
}

async function durationOf(file) {
  const { out } = await run(cfg.ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeoutMs: 60_000 });
  const d = Number(out.trim());
  return Number.isFinite(d) ? d : 0;
}

const SPECIAL = /<\|[^|]*\|>/g;

/**
 * Company vocabulary Whisper tends to misspell (seen in the PRUEBAS run: «Cinerlink», «de gram»).
 * Conservative, whole-word fixes only; extend with VOCABULARY_FIXES='wrong=>Right;other=>Right'.
 */
const DEFAULT_FIXES = [
  // \b does not see accented letters, so the end of the word is checked with a lookahead.
  [/\b[CS]i[nñ]er[ -]?l[iíy]n?[kgc]?s?(?![\p{L}])/giu, 'SynerLink'],
  [/\bsap[ -]send\b/gi, 'SAPSEND'],
  [/\bde ?gram\b/gi, 'Deepgram'],
  [/\bone ?latam\b/gi, 'OneLATAM'],
  [/\bfarma ?l[oó]gica\b/gi, 'Farmalogica'],
];
const EXTRA_FIXES = String(process.env.VOCABULARY_FIXES ?? '')
  .split(';')
  .map((pair) => pair.split('=>'))
  .filter((p) => p.length === 2 && p[0].trim() && p[1].trim())
  .map(([from, to]) => [new RegExp(`\\b${from.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), to.trim()]);

export function fixVocabulary(text) {
  let out = text;
  for (const [re, to] of [...DEFAULT_FIXES, ...EXTRA_FIXES]) out = out.replace(re, to);
  return out;
}

/** Transcribes one WAV file → [{ start, end, text }] relative to the file. */
async function transcribe(wav, dir) {
  if (cfg.engine === 'whisperkit') {
    const report = path.join(dir, 'report');
    await mkdir(report, { recursive: true });
    const argv = ['transcribe', '--audio-path', wav, '--model', cfg.whisperkitModel, '--language', 'es', '--report', '--report-path', report];
    // No --prompt here: with whisperkit-cli 0.x a prompt made it return empty text (tested 2026-12-03).
    if (cfg.whisperkitModelDir) argv.push('--download-model-path', cfg.whisperkitModelDir);
    await run(cfg.whisperkitBin, argv);
    const json = JSON.parse(await readFile(path.join(report, `${path.basename(wav, '.wav')}.json`), 'utf8'));
    return (json.segments ?? [])
      .map((s) => ({ start: Number(s.start) || 0, end: Number(s.end) || 0, text: fixVocabulary(String(s.text ?? '').replace(SPECIAL, '').trim()) }))
      .filter((s) => s.text);
  }
  if (!cfg.whispercppModel) throw new Error('WHISPERCPP_MODEL no está configurado');
  const base = path.join(dir, 'wcpp');
  await run(cfg.whispercppBin, ['-m', cfg.whispercppModel, '-l', 'es', '-oj', '-of', base, '--prompt', cfg.prompt, '-t', String(Math.max(2, Math.floor(os.cpus().length / 2))), wav]);
  const json = JSON.parse(await readFile(`${base}.json`, 'utf8'));
  return (json.transcription ?? [])
    .map((s) => ({ start: (s.offsets?.from ?? 0) / 1000, end: (s.offsets?.to ?? 0) / 1000, text: fixVocabulary(String(s.text ?? '').trim()) }))
    .filter((s) => s.text);
}

function modelName() {
  return cfg.engine === 'whisperkit' ? `whisperkit ${cfg.whisperkitModel}` : `whisper.cpp ${path.basename(cfg.whispercppModel)}`;
}

async function processJob(job) {
  const started = Date.now();
  const dir = path.join(cfg.workDir, `job-${job.id}-${started}`);
  await mkdir(dir, { recursive: true });
  log(`trabajo ${job.id}: ${job.segments.length} segmento(s), ${job.segments.reduce((a, s) => a + s.bytes, 0)} bytes`);
  try {
    const all = [];
    let offset = 0;
    for (const seg of job.segments) {
      const ext = String(job.mimeType).includes('mp4') ? 'm4a' : 'webm';
      const src = path.join(dir, `seg-${seg.segment}.${ext}`);
      const wav = path.join(dir, `seg-${seg.segment}.wav`);
      await download(job.id, seg.segment, src);
      // -fflags +genpts/+igndts: chunk concatenation of a MediaRecorder stream can carry odd timestamps.
      await run(cfg.ffmpeg, ['-nostdin', '-y', '-loglevel', 'error', '-fflags', '+genpts+igndts', '-i', src, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav], { timeoutMs: 30 * 60_000 });
      const dur = await durationOf(wav);
      const parts = await transcribe(wav, dir);
      for (const p of parts) all.push({ start: p.start + offset, end: p.end + offset, text: p.text });
      offset += dur;
    }
    const text = all.map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim();
    const r = await api('POST', `/api/meeting-recordings/worker/${job.id}/result`, {
      text,
      segments: all,
      model: modelName(),
      processingMs: Date.now() - started,
    });
    log(`trabajo ${job.id}: listo en ${Math.round((Date.now() - started) / 1000)} s, ${all.length} segmentos; enviado al asistente: ${r.summaryPosted ? 'sí' : `no (${r.reason ?? ''})`}`);
  } catch (error) {
    log(`trabajo ${job.id}: error`, error.message);
    await api('POST', `/api/meeting-recordings/worker/${job.id}/result`, { error: String(error.message).slice(0, 400) }).catch((e) => log('no se pudo reportar el error', e.message));
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

let stopping = false;
process.on('SIGTERM', () => (stopping = true));
process.on('SIGINT', () => (stopping = true));

log(`transcriptor iniciado: motor ${modelName()}, servidor ${new URL(cfg.url).host}, sondeo cada ${cfg.pollMs / 1000} s`);
let failures = 0;
while (!stopping) {
  try {
    const { job } = await api('POST', '/api/meeting-recordings/worker/claim');
    failures = 0;
    if (job) {
      await processJob(job);
      continue; // look for the next one right away
    }
  } catch (error) {
    failures += 1;
    if (failures === 1 || failures % 30 === 0) log('sondeo falló:', error.message);
  }
  if (once) break;
  await new Promise((r) => setTimeout(r, Math.min(cfg.pollMs * 2 ** Math.min(failures, 4), 5 * 60_000)));
}
log('transcriptor detenido');
