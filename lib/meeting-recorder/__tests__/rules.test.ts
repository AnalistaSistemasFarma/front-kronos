import { describe, expect, it } from 'vitest';
import {
  MAX_JOB_ATTEMPTS,
  buildSummaryRequest,
  buildTranscriptMarkdown,
  formatElapsed,
  isClaimable,
  normalizeMeetingMime,
  normalizeMeetingTitle,
  parseIndex,
  pickMeetingMimeType,
  sanitizeSegments,
  segmentLayout,
  transcriptFileName,
  transcriptLines,
} from '../rules';

describe('meeting recorder rules', () => {
  it('prefers opus/webm and falls back to mp4 (Safari)', () => {
    expect(pickMeetingMimeType((t) => t.startsWith('audio/webm'))).toBe('audio/webm;codecs=opus');
    expect(pickMeetingMimeType((t) => t === 'audio/mp4')).toBe('audio/mp4');
    expect(pickMeetingMimeType(() => false)).toBe('');
    expect(pickMeetingMimeType(undefined)).toBe('');
  });

  it('normalizes only webm/mp4 mime types', () => {
    expect(normalizeMeetingMime('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(normalizeMeetingMime('audio/mp4;codecs=mp4a.40.2')).toBe('audio/mp4');
    expect(normalizeMeetingMime('application/x-msdownload')).toBeNull();
    expect(normalizeMeetingMime(42)).toBeNull();
  });

  it('builds a default title and trims long ones', () => {
    expect(normalizeMeetingTitle('  Comité   semanal ')).toBe('Comité semanal');
    expect(normalizeMeetingTitle('', new Date('2026-12-03T21:52:00Z'))).toMatch(/^Reunión del 3 de diciembre de 2026/);
    expect(normalizeMeetingTitle('x'.repeat(500))).toHaveLength(200);
  });

  it('formats elapsed time', () => {
    expect(formatElapsed(0)).toBe('00:00');
    expect(formatElapsed(65_000)).toBe('01:05');
    expect(formatElapsed(3_723_000)).toBe('1:02:03');
  });

  it('parses bounded indexes', () => {
    expect(parseIndex('3', 10)).toBe(3);
    expect(parseIndex('11', 10)).toBeNull();
    expect(parseIndex('-1', 10)).toBeNull();
    expect(parseIndex('1e3', 10000)).toBeNull();
    expect(parseIndex(null, 10)).toBeNull();
  });

  it('sanitizes worker segments', () => {
    const s = sanitizeSegments([
      { start: 0, end: 1.234, text: '  Hola   a todos ' },
      { start: 2, end: 1, text: 'al revés' },
      { start: 'x', end: 2, text: 'malo' },
      { start: 3, end: 4, text: '' },
      null,
    ]);
    expect(s).toEqual([{ start: 0, end: 1.23, text: 'Hola a todos' }]);
    expect(sanitizeSegments('no')).toEqual([]);
  });

  it('renders transcript lines with timestamps', () => {
    expect(transcriptLines('texto', [])).toBe('texto');
    expect(transcriptLines('', [{ start: 65, end: 70, text: 'Decisión uno' }])).toBe('[01:05] Decisión uno');
  });

  it('builds the transcript markdown and file name', () => {
    const md = buildTranscriptMarkdown({
      title: 'Comité',
      startedAt: new Date('2026-12-03T21:52:00Z'),
      durationMs: 60_000,
      recordedBy: 'Nicolás',
      model: 'whisperkit large-v3',
      text: 'hola',
      segments: [],
    });
    expect(md).toContain('# Transcripción: Comité');
    expect(md).toContain('Duración: 01:00');
    expect(transcriptFileName('Comité de Tecnología', new Date('2026-12-03T21:52:00Z'))).toBe('transcripcion-2026-12-03-comite-de-tecnologia.md');
  });

  it('asks the agent for summary, decisions and commitments, within the message limit', () => {
    const short = buildSummaryRequest({ title: 'R', startedAt: new Date(), durationMs: 1000, transcript: 'corto', maxChars: 8000, hasAttachment: true, inProject: true });
    expect(short.truncated).toBe(false);
    expect(short.body).toContain('**Decisiones**');
    expect(short.body).toContain('responsable y fecha');
    expect(short.body).toContain('tareas del proyecto');
    expect(short.body).not.toMatch(/[«»]/);
    const long = buildSummaryRequest({ title: 'R', startedAt: new Date(), durationMs: null, transcript: 'a'.repeat(20000), maxChars: 8000, hasAttachment: true, inProject: false });
    expect(long.truncated).toBe(true);
    expect(long.body.length).toBeLessThanOrEqual(8000);
    expect(long.body).toContain('continúa en el archivo adjunto');
  });

  it('decides which jobs a worker may claim', () => {
    const now = new Date('2026-12-03T12:00:00Z');
    expect(isClaimable({ status: 'pending', claimed_at: null, attempts: 0 }, now)).toBe(true);
    expect(isClaimable({ status: 'pending', claimed_at: null, attempts: MAX_JOB_ATTEMPTS }, now)).toBe(false);
    expect(isClaimable({ status: 'transcribing', claimed_at: new Date('2026-12-03T11:59:00Z'), attempts: 1 }, now)).toBe(false);
    expect(isClaimable({ status: 'transcribing', claimed_at: new Date('2026-12-03T10:00:00Z'), attempts: 1 }, now)).toBe(true);
    expect(isClaimable({ status: 'ready', claimed_at: null, attempts: 1 }, now)).toBe(false);
  });

  it('groups chunks by segment', () => {
    expect(
      segmentLayout([
        { segment: 1, seq: 0, size_bytes: 5 },
        { segment: 0, seq: 1, size_bytes: 2 },
        { segment: 0, seq: 0, size_bytes: 3 },
      ])
    ).toEqual([
      { segment: 0, chunks: 2, bytes: 5 },
      { segment: 1, chunks: 1, bytes: 5 },
    ]);
  });
});
