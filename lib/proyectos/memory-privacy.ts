import { hasPersonalData } from '../agent-talks/personal-data';
import { hideSecrets } from '../chat/hide-secrets';
import { memoryLine, type MemoryInput } from './project-memory-rules';

/** What must never enter the memory of a project, which every member and every agent of the project reads: passwords, keys and personal data (Ley 1581). */

/** What the filter leaves in the place of a secret. An item that already has it can be corrected and saved again. */
const MASK = '[dato reservado]';

export function hasSecret(text: string): boolean {
  const plain = text.replaceAll(MASK, 'x');
  return hideSecrets(plain) !== plain;
}

/** The pay of the business, as a task: "las comisiones se calculan", "revisa la nomina". Only with the article, and only in the present or the infinitive. */
const PAY = '(?:comision(?:es)?|bonificacion(?:es)?|bonos?|nominas?|honorarios|liquidacion(?:es)?|primas?|ingresos?)';
const TASK = '(?:actualiz|calcul|carg|concili|configur|consolid|elabor|envi|liquid|parametriz|prepar|public|registr|report|revis|valid|verific)(?:an?|en?|ar)|aprueb(?:an?|en?)|aprobar|defin(?:en?|ir)';
const PAY_TASK = new RegExp(`\\b(?:las?|los|el) ${PAY}(?: del? (?:las? |los )?[a-z]+)? se (?:${TASK})\\b|\\b(?:${TASK}) (?:las?|los|el) ${PAY}\\b`, 'gi');
/** With an amount, a verb of receiving or "su", the pay can be of the responsible. */
const OF_SOMEONE =
  /\p{N}|%|\b(?:recib|gan[aoe]|cobr|pag|tien|tuv|deveng|otorg|percib|consign|correspond|dan\b|di(?:o|eron)\b|les?\b|sus?\b|suy|el mismo|ella|propi|ciento|cien|mil|millon|medio|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|veint|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)/iu;

/** The body as it is read next to the name of the responsible: who revises the payroll is not who receives it. The body alone is always read complete. */
function besideResponsible(m: Pick<MemoryInput, 'body' | 'responsible'>): string {
  const plain = m.body.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').replace(/\s+/g, ' ');
  return OF_SOMEONE.test(`${plain} ${m.responsible ?? ''}`) ? m.body : plain.replace(PAY_TASK, 'revisa el informe');
}

/** The reason to refuse the item, for the person who writes it, or null. It reads the whole line, because the name can be in "responsible". */
export function memoryProblem(m: Pick<MemoryInput, 'kind' | 'body' | 'responsible'>): string | null {
  const line = memoryLine(m);
  if ([line, m.body, m.responsible ?? ''].some(hasSecret)) return 'El texto parece tener una contraseña o una llave de acceso. La memoria la leen todos los miembros: quite ese dato.';
  const body = besideResponsible(m);
  // Each sentence too: the filter reads one sentence at a time, and the name is only in the first one.
  const beside = [body, ...body.split(/(?<=[.;?!])\s+/)].map((said) => `${m.responsible ?? ''} ${said}`);
  if ([m.body, memoryLine({ ...m, body }), ...beside].some(hasPersonalData)) {
    return 'El texto parece tener datos personales protegidos por la Ley 1581 (pagos, salud, cuentas, sanciones, identificación o dirección de una persona). Quite ese dato.';
  }
  return null;
}
