/** Keys and passwords that a person pasted in a chat never travel to another conversation, not even for the same person. */
const HIDDEN = '[dato reservado]';
/** Text that must never leave the direct chat, not even for the same person. */
const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[^-]*/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}/gi,
];
/** "password: x", "la clave es x", "API_KEY=x": the label stays and the value goes. */
const LABELLED_SECRET = /(password|passwd|pwd|contraseña|contrasena|clave|secret|api[_-]?key|token|pin)(["'`*]{0,3}\s{0,3}(?:=|:|\bes\b)\s{0,3}["'`*]{0,3})([^\s"'`*]{4,})/gi;
/**
 * "la contraseña del portal es x1": up to six words between the label and the value, in the same line. A sentence can have this shape
 * without a password, so the value must have a digit or a symbol. Every repetition has a limit, so a long text takes linear time.
 */
/* eslint-disable security/detect-unsafe-regex, security/detect-non-literal-regexp -- fixed patterns with limited repetitions; the test measures them with 200 KB */
const DISTANT_SECRET = new RegExp(
  [
    /(?<!\p{L})(password|passwd|pwd|contraseña|contrasena|clave|secret|api[_-]?key|token|pin)/u,
    /((?:[ \t]{1,3}[\p{L}\p{N}_/@.-]{0,39}[\p{L}\p{N}_]){0,6}?(?:[ \t]{1,3}es(?:\s{0,3}:|(?=\s))|["'`*]{0,3}[ \t]{0,3}[:=])\s{0,3}["'`*]{0,3})/u,
    /(?=[^\s"'`]{0,200}?(?:[\p{N}#$%&@+=_^~]|[!?*][\p{L}\p{N}]))[^\s"'`]{4,}/u,
  ].map((part) => part.source).join(''),
  'giu',
);
/** The code of a document or an item, such as FR-123 or GC-PR-004, with the punctuation of the sentence after it. */
const ITEM_CODE = /^[A-Z0-9]+(?:-[A-Z0-9]+){1,3}[.,;:)]*$/;
/** "la clave del documento es x1" names a document or an item. With a second label in the link, the value can be a password. */
const ITEM_LINK = /^[ \t]+del?[ \t]+(?:documento|art[ií]culo|producto|proceso|formato)(?!\p{L})(?!.*(?:password|passwd|pwd|contraseña|contrasena|clave|secret|api[_-]?key|token|pin))/iu;
/** Any other symbol, such as * or #, makes the value a possible password. */
const PLAIN_VALUE = /^[\p{L}\p{N}./-]+[,;:)]*$/u;
const namesItem = (link: string, value: string) => ITEM_CODE.test(value) || (ITEM_LINK.test(link) && PLAIN_VALUE.test(value));
/* eslint-enable security/detect-unsafe-regex, security/detect-non-literal-regexp */

export function hideSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, HIDDEN);
  const mask = (_all: string, label: string, link: string) => `${label}${link}${HIDDEN}`;
  return out.replace(LABELLED_SECRET, mask).replace(DISTANT_SECRET, (all: string, label: string, link: string) => (namesItem(link, all.slice(label.length + link.length)) ? all : mask(all, label, link)));
}
