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
/* eslint-disable security/detect-unsafe-regex, security/detect-non-literal-regexp -- fixed patterns with limited repetitions, or over a short value; the test measures them with 200 KB */
/** The text before "clave" when it is a noun ("la clave", "- clave"). In "el indicador clave" it is an adjective. */
const BEFORE_NOUN = /(?:^|[^\p{L}\p{N}\p{M}\s_–—-]|[️⃣]|(?:^|\s)[_–—-]{1,3}|(?<!\p{L})(?:las?|sus?|mis?|tus?|unas?|estas?|esas?|nuevas?|nuestras?|otras?|mismas?|cada|de|con|y|o))[ \t]{0,3}/u.source;
const NOUN_POSITION = new RegExp(`${BEFORE_NOUN}$`, 'imu');
/** Up to six words before a colon, without the verb: "clave del portal: x1" is a label after any word. */
const COLON_AHEAD = /(?=(?:[ \t]{1,3}(?!es(?![\p{L}\p{N}]))[\p{L}\p{N}_/@.-]{0,39}[\p{L}\p{N}_]){0,6}?["'`*]{0,3}[ \t]{0,3}:)/u.source;
/**
 * "la contraseña del portal es x1": up to six words between the label and the value, in the same line. A sentence can have this shape
 * without a password, so the value must have a digit or a symbol. Every repetition has a limit, so a long text takes linear time.
 */
const DISTANT_SECRET = new RegExp(
  [
    `(?<!\\p{L})(password|passwd|pwd|contraseña|contrasena|(?<=${BEFORE_NOUN})clave|clave${COLON_AHEAD}|secret|api[_-]?key|token|pin)`,
    /((?:[ \t]{1,3}[\p{L}\p{N}_/@.-]{0,39}[\p{L}\p{N}_]){0,6}?(?:[ \t]{1,3}es(?:\s{0,3}:|(?=\s))|["'`*]{0,3}[ \t]{0,3}[:=])\s{0,3}["'`*]{0,3})/u.source,
    /(?=[^\s"'`]{0,200}?(?:[\p{N}#$%&@+=_^~]|[!?*][\p{L}\p{N}]))[^\s"'`]{4,}/u.source,
  ].join(''),
  'gimu',
);
/** Business data is short. A longer value is hidden without more checks. */
const MAX_BUSINESS_VALUE = 60;
/** The code of a document or an item, such as FR-123 or GC-PR-004, with the punctuation of the sentence after it. */
const ITEM_CODE = /^[A-Z0-9]+(?:-[A-Z0-9]+){1,3}[.,;:)]*$/;
/** "la clave del documento es x1" names a document or an item. With a second label in the link, the value can be a password. */
const ITEM_LINK = /^[ \t]+del?[ \t]+(?:documento|art[ií]culo|producto|proceso|formato)(?!\p{L})(?!.*(?:password|passwd|pwd|contraseña|contrasena|clave|secret|api[_-]?key|token|pin))/iu;
/** Any other symbol, such as * or #, makes the value a possible password. */
const PLAIN_VALUE = /^[\p{L}\p{N}./-]+[,;:)]*$/u;
const MONEY = /^(?:COP\$?|\$)\d+(?:[.,]\d+)*[MK]?[.,;:)]*$/;
const GROUPED_MONEY = /^(?:COP\$?|\$)\d{1,3}(?:\.\d{3})+(?:,\d+)?[.,;:)]*$/;
const AMOUNT = /^\d+(?:[.,]\d+)*$/;
const GROUPED_AMOUNT = /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/;
/** The word after an amount. Any other word, such as "y", does not make the number an amount. */
const UNIT = /^[ \t]{1,3}(?:%|(?:unidad(?:es)?|unds?|pesos|cop|usd|d[oó]lares|mil|mill[oó]n|millones|kg|kilos?|kilogramos|gramos|g|mg|ml|litros?|cajas?|frascos?|ampollas?|tabletas?|c[aá]psulas?|viales|d[ií]as|horas|personas|clientes|pedidos|facturas|registros)(?![\p{L}\p{N}]))/iu;
const EMAIL = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+[.,;:)]*$/;
const DIGITS_WITH_HYPHEN = /^\d+(?:-\d+)+[.,;:)]*$/;
/* eslint-enable security/detect-unsafe-regex, security/detect-non-literal-regexp */

interface Found { label: string; link: string; value: string; before: string; after: string }
const isAmbiguousLabel = (label: string) => label.toLowerCase() === 'clave';
/** "indicador clave", "persona clave": the word is not a label. */
const isAdjective = ({ label, before }: Found) => isAmbiguousLabel(label) && !NOUN_POSITION.test(before);

/** "Meta clave: $1.500.000": the value is next to the adjective, so only clear business data stays. */
function isKeyFact(found: Found): boolean {
  const { value, after } = found;
  if (value.length > MAX_BUSINESS_VALUE || !isAdjective(found)) return false;
  return GROUPED_MONEY.test(value) || EMAIL.test(value) || (AMOUNT.test(value) && UNIT.test(after));
}

/** True when the value is money, an amount with its unit, or the code of a document or an item. */
function isBusinessData(found: Found): boolean {
  const { label, link, value, after } = found;
  if (value.length > MAX_BUSINESS_VALUE) return false;
  if (isKeyFact(found)) return true;
  if (/^pin$/i.test(label) && DIGITS_WITH_HYPHEN.test(value)) return false;
  if (GROUPED_AMOUNT.test(value) && UNIT.test(after)) return true;
  if (ITEM_CODE.test(value)) return true;
  return isAmbiguousLabel(label) && (MONEY.test(value) || (AMOUNT.test(value) && UNIT.test(after)) || (ITEM_LINK.test(link) && PLAIN_VALUE.test(value)));
}

const hideUnless = (keep: (found: Found) => boolean) => (all: string, label: string, link: string, ...rest: unknown[]): string => {
  const [start, whole] = rest.slice(-2) as [number, string];
  const end = start + all.length;
  const found = { label, link, value: all.slice(label.length + link.length), before: whole.slice(Math.max(0, start - 20), start), after: whole.slice(end, end + 20) };
  return keep(found) ? all : `${label}${link}${HIDDEN}`;
};

export function hideSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, HIDDEN);
  return out.replace(LABELLED_SECRET, hideUnless(isKeyFact)).replace(DISTANT_SECRET, hideUnless(isBusinessData));
}
