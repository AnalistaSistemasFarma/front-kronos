/**
 * Markdown → plain text for compact places (project list cards), 2026-12-09.
 *
 * The description is stored as raw Markdown. A clamped card has no room for headings,
 * lists or tables, so it shows the text without the marks. Pure and linear: every
 * pattern is anchored or bounded (no nested quantifiers, see security/detect-unsafe-regex).
 */

function stripQuotePrefix(line: string): string {
  let rest = line;
  for (;;) {
    const m = /^ {0,3}> ?/.exec(rest);
    if (!m) return rest;
    rest = rest.slice(m[0].length);
  }
}

function stripInline(text: string): string {
  return (
    text
      // Images and links keep their visible text.
      .replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
      .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
      // Bold, strike, inline code.
      .replace(/\*\*|__|~~|`/g, '')
      // Single-mark emphasis (*x* or _x_), only when it wraps a word.
      .replace(/(^|[^\w*])\*([^\s*][^*\n]*?[^\s*]|[^\s*])\*(?![\w*])/g, '$1$2')
      .replace(/(^|[^\w])_([^\s_][^_\n]*?[^\s_]|[^\s_])_(?!\w)/g, '$1$2')
  );
}

export function markdownToPlainText(raw: string | null | undefined): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) return '';

  const out: string[] = [];
  for (const original of raw.split('\n')) {
    const trimmed = original.trim();
    // Code fences, horizontal rules and table separator rows carry no text.
    if (/^(```|~~~)/.test(trimmed)) continue;
    if (/^[-*_\s]+$/.test(trimmed) && trimmed.replace(/\s/g, '').length >= 3) continue;
    if (/^[|:\s-]+$/.test(trimmed) && trimmed.includes('-') && trimmed.includes('|')) continue;

    let line = stripQuotePrefix(original).trim();
    line = line.replace(/^#{1,6}\s+/, '');
    line = line.replace(/^(?:[-*+]|\d{1,9}[.)])\s+/, '');
    line = line.replace(/^\[[ xX]\]\s+/, '');
    if (line.includes('|')) {
      line = line
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean)
        .join(' · ');
    }
    line = stripInline(line).trim();
    if (line) out.push(line);
  }
  return out.join(' ').replace(/\s+/g, ' ').trim();
}
