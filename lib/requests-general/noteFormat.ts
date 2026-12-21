/**
 * Decides whether a request note is rich text (Markdown or an OpenUI block) or plain text.
 * Plain notes keep their old look (line breaks as typed); rich notes, usually written by AI
 * agents, render with the chat Markdown renderer (tables, lists, headings, OpenUI blocks).
 */

const RICH_PATTERNS: RegExp[] = [
  /^```/m, // fenced block, including ```openui
  /^\s{0,3}#{1,6}\s+\S/m, // heading
  /^\s*\|.*\|\s*$\n^\s*\|?\s*:?-{3,}/m, // table header + separator
  /^\s*([-*+]|\d+[.)])\s+\S/m, // list item
  /\*\*[^*\n]+\*\*/, // bold
  /\[[^\]\n]+\]\((https?:\/\/|\/)[^)\s]+\)/, // link
  /^\s*>\s+\S/m, // quote
];

/** True when the note has Markdown or OpenUI formatting worth rendering. */
export function isRichNote(text: string | null | undefined): boolean {
  if (!text) return false;
  return RICH_PATTERNS.some((re) => re.test(text));
}
