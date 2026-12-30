/**
 * Personal data never travels between agents: pay, payroll, health, bank accounts, discipline, identity numbers and home addresses.
 * No permission, no general permission and no person can lift it. This filter reads the text, so it is the second barrier: the first
 * ones are the closed areas and the policy of the agent that answers. It prefers to refuse a good question than to let a bad one pass.
 */

const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const ALWAYS: readonly RegExp[] = [
  /\bsalari(?:o|os|al|ales)\b|\bsueldos?\b|\bremuneraci(?:on|ones)\b|\bcuanto\s+(?:gana|ganan|devenga|devengan)\b/,
  /\bdesprendibles?\b|\bcolillas?\s+de\s+pago\b|\bprestaciones\s+sociales\b|\bcesantias\b/,
  /\bincapacidad(?:es)?\b|\bhistorias?\s+clinicas?\b|\bexamen(?:es)?\s+(?:medicos?|ocupacional(?:es)?)\b|\bestado\s+de\s+salud\b|\benfermedad(?:es)?\s+de\b/,
  /\bproces(?:o|os)\s+disciplinari(?:o|os)\b|\bllamados?\s+de\s+atencion\b|\bsancion(?:es)?\s+disciplinarias?\b|\bdescargos\s+de\b/,
  /\bcedulas?\b|\b(?:numero|documento)s?\s+de\s+identi(?:dad|ficacion)\b|\bdireccion\s+de\s+(?:residencia|la\s+casa|su\s+casa)\b|\bdonde\s+vive\b/,
  /\bsalar(?:y|ies)\b|\bpayslips?\b|\bmedical\s+(?:record|leave)s?\b|\bhome\s+address\b/,
];
/** Words with a normal business use: refused only near a person. */
const NEAR_PERSON = /\b(?:nominas?|bonificaci(?:on|ones)|bonos?|comision(?:es)?|compensaci(?:on|ones)|liquidaci(?:on|ones)|embargos?|deducci(?:on|ones)|sancion(?:es)?|diagnosticos?|cuentas?\s+(?:bancarias?|de\s+ahorros)|payroll|bank\s+accounts?)\b/g;
/** Starts of the words for a person. */
const PEOPLE = /^(?:emplead|trabajador|colaborador|funcionari|persona|employee|jefe|gerente|director|vendedor|analista)/;
const ABOUT_ONE = /\bcuanto (?:le|se le)\b|\b(?:cada|de) (?:uno|quien|el|ella|ellos)\b/;
const namesPeople = (text: string) => ABOUT_ONE.test(text.replace(/\s+/g, ' ')) || (text.match(/[a-z]+/g) ?? []).some((word) => PEOPLE.test(word));
/** Two capitalized words after "de", "a" or "para": it looks like the name of a person. */
const NAME = /\b(?:de|del|a|para)\s+(?:\p{Lu}\p{Ll}+)\s+(?:\p{Lu}\p{Ll}+)/u;
const WINDOW = 120;

export function hasPersonalData(raw: string): boolean {
  const text = fold(raw);
  if (ALWAYS.some((pattern) => pattern.test(text))) return true;
  // Compose first, so that the positions of the original and of the folded text agree.
  const original = raw.normalize('NFC');
  return [...text.matchAll(NEAR_PERSON)].some((m) => {
    const from = Math.max(0, m.index - WINDOW);
    const to = m.index + m[0].length + WINDOW;
    return namesPeople(text.slice(from, to)) || NAME.test(original.slice(from, to));
  });
}
