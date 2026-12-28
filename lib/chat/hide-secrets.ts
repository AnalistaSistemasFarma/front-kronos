/** Keys and passwords that a person pasted in a chat never travel to another conversation, not even for the same person. */
const HIDDEN = '[dato reservado]';
/** Text that must never leave the direct chat, not even for the same person. */
const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[^-]*(?:-----END [A-Z ]{0,30}PRIVATE KEY-----)?/g,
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

export function hideSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, HIDDEN);
  return out.replace(LABELLED_SECRET, (_all, label: string, link: string) => `${label}${link}${HIDDEN}`);
}
