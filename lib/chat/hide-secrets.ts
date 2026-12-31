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
 * without a password ("el indicador clave de ventas es 12"), so "clave" must be a noun: at the start, or after an article, "y", "o" or a mark. Also, the value must have a digit or a symbol. Every repetition has a limit, so a long text takes linear time.
 */
/* eslint-disable security/detect-unsafe-regex, security/detect-non-literal-regexp -- fixed patterns with limited repetitions; the test measures them with 200 KB */
const DISTANT_SECRET = new RegExp(
  [
    /(?<!\p{L})(password|passwd|pwd|contraseña|contrasena|(?<=(?:^|[.!?¿¡:;,()/"'`]|(?:^|\s)[-–—•*#>_]{1,3}|(?<!\p{L})(?:las?|sus?|mis?|tus?|unas?|estas?|nuevas?|y|o))[ \t]{0,3})clave|secret|api[_-]?key|token|pin)/u,
    /((?:[ \t]{1,3}[\p{L}\p{N}_/@.-]{0,39}[\p{L}\p{N}_]){0,6}?(?:[ \t]{1,3}es(?:\s{0,3}:|(?=\s))|["'`*]{0,3}[ \t]{0,3}[:=])\s{0,3}["'`*]{0,3})/u,
    /(?=[^\s"'`]{0,200}?(?:[\p{N}#$%&@+=_^~]|[!?*][\p{L}\p{N}]))[^\s"'`]{4,}/u,
  ].map((part) => part.source).join(''),
  'gimu',
);
/** The code of a document or an item, such as FR-123 or GC-PR-004, with the punctuation of the sentence after it. */
const ITEM_CODE = /^[A-Z0-9]+(?:-[A-Z0-9]+){1,3}[.,;:)]*$/;
/** "la clave del documento es x1" names a document or an item. With a second label in the link, the value can be a password. */
const ITEM_LINK = /^[ \t]+del?[ \t]+(?:documento|art[ií]culo|producto|proceso|formato)(?!\p{L})(?!.*(?:password|passwd|pwd|contraseña|contrasena|clave|secret|api[_-]?key|token|pin))/iu;
/** Any other symbol, such as * or #, makes the value a possible password. */
const PLAIN_VALUE = /^[\p{L}\p{N}./-]+[,;:)]*$/u;
const MONEY = /^(?:COP\$?|\$)\d[\d.,]*[MK]?[.,;:)]*$/;
const AMOUNT = /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/;
/** The word after an amount. Any other word, such as "y", does not make the number an amount. */
const UNIT = /^[ \t]{1,3}(?:%|(?:unidad(?:es)?|unds?|pesos|cop|usd|d[oó]lares|mil|mill[oó]n|millones|kg|kilos?|kilogramos|gramos|g|mg|ml|litros?|cajas?|frascos?|ampollas?|tabletas?|c[aá]psulas?|viales|d[ií]as|horas|personas|clientes|pedidos|facturas|registros)(?![\p{L}\p{N}]))/iu;
const DIGITS_WITH_HYPHEN = /^\d+(?:-\d+)+[.,;:)]*$/;

/** True when the value is business data: money, an amount with its unit, or the code of a document or an item. */
function isBusinessData(label: string, link: string, value: string, after: string): boolean {
  if (MONEY.test(value) || (AMOUNT.test(value) && UNIT.test(after))) return true;
  if (/^pin$/i.test(label) && DIGITS_WITH_HYPHEN.test(value)) return false;
  return ITEM_CODE.test(value) || (/^clave$/i.test(label) && ITEM_LINK.test(link) && PLAIN_VALUE.test(value));
}
/* eslint-enable security/detect-unsafe-regex, security/detect-non-literal-regexp */

export function hideSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, HIDDEN);
  const mask = (_all: string, label: string, link: string) => `${label}${link}${HIDDEN}`;
  return out.replace(LABELLED_SECRET, mask).replace(DISTANT_SECRET, (all: string, label: string, link: string, start: number, whole: string) => {
    const end = start + all.length;
    return isBusinessData(label, link, all.slice(label.length + link.length), whole.slice(end, end + 20)) ? all : mask(all, label, link);
  });
}
