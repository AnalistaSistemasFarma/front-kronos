/**
 * Splits a chat message body into Markdown text and ```openui blocks.
 *
 * Pure and dependency-free on purpose: ChatMarkdown calls `hasOpenUiBlock` on
 * every message, and the OpenUI parser (heavier) is only loaded when a block is
 * actually present.
 */

export type MessageSegment =
  | { kind: 'markdown'; text: string }
  | { kind: 'openui'; source: string; closed: boolean };

/** Fence opener: ``` or ~~~ followed by the `openui` language tag. */
const OPENER = /^ {0,3}(`{3,}|~{3,})[ \t]*openui[ \t]*$/i;

/** Any fence opener (with or without a language tag). */
const ANY_OPENER = /^ {0,3}(`{3,}|~{3,})/;

/** A closing fence: up to 3 spaces, at least as many fence chars as the opener, then blanks. */
function closerFor(fence: string): { test: (line: string) => boolean } {
  const char = fence[0];
  return {
    test(line: string) {
      const body = line.replace(/^ {0,3}/, '').replace(/[ \t]+$/, '');
      return body.length >= fence.length && [...body].every((c) => c === char);
    },
  };
}

/** Cheap check used before loading anything else. */
export function hasOpenUiBlock(body: string | null | undefined): boolean {
  if (!body) return false;
  return /(^|\n) {0,3}(`{3,}|~{3,})[ \t]*openui[ \t]*(\r?\n|$)/i.test(body);
}

/**
 * Splits the body. An unclosed block (message cut, or still being written)
 * is returned with `closed: false` so the renderer can show it as source.
 */
export function splitOpenUiSegments(body: string): MessageSegment[] {
  const lines = body.split(/\r?\n/);
  const segments: MessageSegment[] = [];
  let buffer: string[] = [];

  const flushMarkdown = () => {
    const text = buffer.join('\n');
    if (text.trim().length > 0) segments.push({ kind: 'markdown', text });
    buffer = [];
  };

  let i = 0;
  while (i < lines.length) {
    const match = OPENER.exec(lines[i]);
    if (!match) {
      // Any other fenced block (```ts, ```markdown …) is copied verbatim, so an
      // openui example shown inside it is NOT rendered.
      const other = ANY_OPENER.exec(lines[i]);
      buffer.push(lines[i]);
      i += 1;
      if (other) {
        const otherCloser = closerFor(other[1]);
        while (i < lines.length) {
          buffer.push(lines[i]);
          i += 1;
          if (otherCloser.test(lines[i - 1])) break;
        }
      }
      continue;
    }
    const closer = closerFor(match[1]);
    const source: string[] = [];
    let j = i + 1;
    let closed = false;
    while (j < lines.length) {
      if (closer.test(lines[j])) {
        closed = true;
        break;
      }
      source.push(lines[j]);
      j += 1;
    }
    flushMarkdown();
    segments.push({ kind: 'openui', source: source.join('\n'), closed });
    i = closed ? j + 1 : j;
  }
  flushMarkdown();
  return segments;
}
