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
const LABELLED_SECRET = /(password|passwd|pwd|contraseña|contrasena|clave|secret|api[_-]?key|token|pin)(["'`*]{0,3}\s{0,3}(?:=|:|\bes\b)\s{0,3}["'`*]{0,3})(?!\[dato reservado\])([^\s"'`]{4,})/gi;
/** "https://user:password@server": the password goes. */
const URL_PASSWORD = /(?<![\p{L}\p{N}])([a-z][a-z0-9+.-]{1,20}:\/\/[^\s:@/]{0,100}:)([^\s/]{2,200})(?=@)/giu;
/* eslint-disable security/detect-unsafe-regex, security/detect-non-literal-regexp -- fixed patterns with limited repetitions, or over a short value; the test measures them with 200 KB */
/** The text before "clave" when it is a noun ("la clave", "- clave"). In "el indicador clave" it is an adjective, not a label. */
const BEFORE_NOUN = /(?<=(?:^|[^\p{L}\p{N}\p{M}\s_–—-]|[️⃣]|(?:^|\s)[_–—-]{1,3}|(?<!\p{L})(?:las?|sus?|mis?|tus?|unas?|estas?|esas?|nuevas?|nuestras?|otras?|mismas?|cada|de|con|y|o))[ \t]{0,3})/u.source;
/**
 * "la contraseña del portal es x1": one to six words and "es" between the label and the value, in the same line. A sentence can have
 * this shape without a password, so the value must have a digit or a symbol. Every repetition has a limit, so a long text takes linear time.
 */
const DISTANT_SECRET = new RegExp(
  [
    `(?<!\\p{L})(password|passwd|pwd|contraseña|contrasena|${BEFORE_NOUN}clave|secret|api[_-]?key|token|pin)`,
    /((?:[ \t]{1,3}[\p{L}\p{N}_/@.-]{0,39}[\p{L}\p{N}_]){1,6}?[ \t]{1,3}es(?:\s{0,3}:|(?=\s))\s{0,3}["'`*]{0,3})/u.source,
    /(?=[^\s"'`]{0,200}?(?:[\p{N}#$%&@+=_^~]|[!?*][\p{L}\p{N}]))([^\s"'`]{4,})/u.source,
  ].join(''),
  'gimu',
);
/** One word of the text between the label and ":" or "=". */
const LINK_WORD = /[ \t]{1,3}\(?[\p{L}\p{N}_/@.-]{0,39}[\p{L}\p{N}_]\)?/u.source;
const COLON = /[ \t]{0,3}["'`*]{0,3}[:=]\s{0,3}["'`*]{0,3}/.source;
const ANY_VALUE = /(?!\[dato reservado\])([^\s"'`]{4,})/.source;
const CODE_VALUE = /(?=[^\s"'`]{0,200}?(?:[\p{N}#$%&@+=_^~]|[!?*][\p{L}\p{N}]))([^\s"'`]{4,})/u.source;
const SERVICE = '(?:wi-?fi|red|portal|correo|sistema|usuario|servidor|vpn|equipo|computador|router)';
/** "Contraseña del portal: x", "pass: x", "Clave de acceso: x". These labels have one meaning, so an ordinary word is hidden too. */
const DISTANT_COLON = new RegExp(
  `(?<!\\p{L})(?:(password|passwd|pwd|pass|contraseña|contrasena)((?:${LINK_WORD}){0,6}?${COLON})|(${BEFORE_NOUN}clave)([ \\t]{1,3}(?:de[ \\t]{1,3}(?:acceso|ingreso)|del?[ \\t]{1,3}(?:la[ \\t]{1,3})?${SERVICE})${COLON}))${ANY_VALUE}`,
  'gimu',
);
/** "La clave del cofre: x1". These labels have other meanings ("la clave del éxito: trabajar"), so the value must have a digit or a symbol. */
const DISTANT_COLON_CODE = new RegExp(`(?<!\\p{L})(${BEFORE_NOUN}clave|secret|api[_-]?key|token|pin)((?:${LINK_WORD}){1,6}?${COLON})${CODE_VALUE}`, 'gimu');
/** "password x1": nothing between the two. */
const NEXT_SECRET = new RegExp(`(?<!\\p{L})(password|passwd|pwd|contraseña|contrasena|(?:pass|${BEFORE_NOUN}clave)(?=[ \\t]{1,3}[^\\s\\p{L}]{0,200}\\p{L})(?=[ \\t]{1,3}[^\\s\\p{N}]{0,200}\\p{N}))([ \\t]{1,3}["'\`*]{0,3})${CODE_VALUE}`, 'gimu');
/** "La clave del cierre: 15/01/2027", "la clave del mes: 98,5%". */
const DATE_OR_PERCENT = /^(?:\d{1,2}[/-]\d{1,2}[/-]\d{4}|\d{4}-\d{2}-\d{2}|\d{1,3}(?:[.,]\d{1,2})?%)[.,;:)]*$/;
/** Business data is short. A longer value is hidden without more checks. */
const MAX_BUSINESS_VALUE = 60;
/** The code of a document or an item, such as FR-123 or GC-PR-004, with the punctuation of the sentence after it. */
const ITEM_CODE = /^[A-Z0-9]+(?:-[A-Z0-9]+){1,3}[.,;:)]*$/;
/** "la clave del documento es x1" names a document or an item. With a second label in the link, the value can be a password. */
const ITEM_LINK = /^[ \t]+del?[ \t]+(?:documento|art[ií]culo|producto|proceso|formato)(?!\p{L})(?!.*(?:password|passwd|pwd|contraseña|contrasena|clave|secret|api[_-]?key|token|pin))/iu;
/** Any other symbol, such as * or #, makes the value a possible password. */
const PLAIN_VALUE = /^[\p{L}\p{N}./-]+[,;:)]*$/u;
const MONEY = /^(?:COP\$?|\$)\d+(?:[.,]\d+)*[MK]?[.,;:)]*$/;
const AMOUNT = /^\d+(?:[.,]\d+)*$/;
const GROUPED_AMOUNT = /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/;
/** The word after an amount. Any other word, such as "y", does not make the number an amount. */
const UNIT = /^[ \t]{1,3}(?:%|(?:unidad(?:es)?|unds?|pesos|cop|usd|d[oó]lares|mil|mill[oó]n|millones|kg|kilos?|kilogramos|gramos|g|mg|ml|litros?|cajas?|frascos?|ampollas?|tabletas?|c[aá]psulas?|viales|d[ií]as|horas|personas|clientes|pedidos|facturas|registros)(?![\p{L}\p{N}]))/iu;
const DIGITS_WITH_HYPHEN = /^\d+(?:-\d+)+[.,;:)]*$/;
/* eslint-enable security/detect-unsafe-regex, security/detect-non-literal-regexp */

/** True when the value is money, an amount with its unit, or the code of a document or an item. */
function isBusinessData(label: string, link: string, value: string, after: string): boolean {
  if (value.length > MAX_BUSINESS_VALUE) return false;
  if (ITEM_CODE.test(value)) return !(/^pin$/i.test(label) && DIGITS_WITH_HYPHEN.test(value));
  if (GROUPED_AMOUNT.test(value) && UNIT.test(after)) return true;
  if (!/^clave$/i.test(label)) return false;
  return MONEY.test(value) || (AMOUNT.test(value) && UNIT.test(after)) || (ITEM_LINK.test(link) && PLAIN_VALUE.test(value));
}

export function hideSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, HIDDEN);
  out = out.replace(URL_PASSWORD, (_all, link: string) => `${link}${HIDDEN}`);
  out = out.replace(LABELLED_SECRET, (_all, label: string, link: string) => `${label}${link}${HIDDEN}`);
  out = out.replace(DISTANT_COLON, (_all, label?: string, link?: string, key?: string, of?: string) => `${label ?? key}${link ?? of}${HIDDEN}`);
  const unlessBusiness = (all: string, label: string, link: string, value: string, start: number, whole: string) => {
    const end = start + all.length;
    return isBusinessData(label, link, value, whole.slice(end, end + 20)) ? all : `${label}${link}${HIDDEN}`;
  };
  out = out.replace(DISTANT_COLON_CODE, (all: string, label: string, link: string, value: string, start: number, whole: string) =>
    /^clave$/i.test(label) && DATE_OR_PERCENT.test(value) ? all : unlessBusiness(all, label, link, value, start, whole));
  return out.replace(NEXT_SECRET, unlessBusiness).replace(DISTANT_SECRET, unlessBusiness);
}
