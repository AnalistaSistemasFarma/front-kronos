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
/** What can follow the task. "se calculan altas" or "la liquidacion por renuncia" say something of a person. */
const THEN = '(?=\\s*(?:$|[.,;:)])|\\s+(?:y|e|con|segun|sobre|en|antes|despues|cada|para|desde|mediante|a|al|el|la|los|las|manualmente|automaticamente|trimestralmente|(?:del?|por) (?:la |el |los |las )?(?:mes|trimestre|semestre|ano|periodo|cierre|area|empresa|compania|grupo|canal|linea|producto|centro|personal|ventas?|comisiones))\\b)';
const PAY_TASK = new RegExp(`\\b(?:las?|los|el) ${PAY}(?: del? (?:las? |los )?[a-z]+)? se (?:${TASK})${THEN}|\\b(?:${TASK}) (?:las?|los|el) ${PAY}${THEN}`, 'gi');
/** With an amount, a verb of receiving, "su" or the end of a contract, the pay can be of the responsible. */
const OF_SOMEONE =
  /\p{N}|%|\b(?:recib|gan[aoe]|cobr|pag|tien|tuv|deveng|otorg|percib|consign|correspond|dan\b|di(?:o|eron)\b|les?\b|sus?\b|suy|el mismo|ella|propi|ciento|cien|mil|millon|medio|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|veint|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|retir|renunci|desp[ie]d|desvincul|terminacion|jubil|pension|pendient|atras|alt[oa]s?\b|baj(?:as?|os)\b|elevad)/iu;

const ILLNESS =
  '(?:diabetes|hipertension|cancer|tumor|leucemia|linfoma|vih|sida|asma|epilepsia|depresion|ansiedad|migranas?|artritis|artrosis|lupus|hepatitis|covid|gastritis|parkinson|alzheimer|esquizofrenia|trastorno|fibromialgia|insuficiencia (?:renal|cardiaca)|infarto|hernia|enfermedad|quimioterapia|radioterapia|dialisis|cirugia)';
/**
 * Only for the memory, which also keeps short facts without a name. The common rules (personal-data-rules.json) are the same file in the
 * runtime of the agents and do not change here. The text is in lower case and without accents.
 */
const PRIVATE_FACTS = [
  // An identity number: up to 8 digits, or 10 that start with 1.
  // eslint-disable-next-line security/detect-unsafe-regex -- bounded repetitions; the linear-time test covers it
  /\b(?:documento|cedula|identidad|identificacion)(?:\s*(?:\b(?:de identidad|numero|nro|no|n|es|con)\b\.?|[#:(°º])){0,3}\s*(?:1\d{9}|\d{7,8}|1[.,]\d{3}[.,]\d{3}[.,]\d{3}|\d{1,2}[.,]\d{3}[.,]\d{3})(?![\d.,-]*\d)/,
  // An account number, not an amount of savings.
  // eslint-disable-next-line security/detect-unsafe-regex -- bounded repetitions; the linear-time test covers it
  /\b(?:ahorros?|corriente|nequi|daviplata)\b[^\d$.;]{0,25}\d(?:[ -]?\d){8,15}(?![\d.,-]*\d)/,
  new RegExp(`(?<!\\bindicad[oa]s? (?:para|en) (?:el )?)\\btratamiento (?:medico\\b|psic|psiquiatr|oncolog|(?:de|con|por|para|contra) (?:la |el |su |una? )?${ILLNESS}\\b)`),
  new RegExp(`\\b(?:tiene|tuvo|tenia|padec\\w{1,4}|sufr\\w{1,4}|present[ao]|vive con|recibe|detectaron|diagnosticaron|(?:esta|sigue|continua) (?:en|con)|diagnosticad[oa] (?:con|de)) (?:de |una? |el |la )?${ILLNESS}\\b`),
  /\b(?:es|esta) (?:diabetic|hipertens|asmatic|epileptic|alcoholic|embarazad|bipolar)/,
];
/** "5.000.000 mensuales" is pay, unless the text says what the business pays or sells. */
const MONTHLY_PAY =
  // eslint-disable-next-line security/detect-unsafe-regex -- bounded repetitions; the linear-time test covers it
  /(?:\$ ?\d[\d.,]{4,}|\b\d{1,3}(?:[.,']\d{3}){2,}|\b\d{6,9}|\b\d{1,3}(?:[.,]\d{1,2})? ?(?:millones|mm))(?: ?(?:cop|pesos|de pesos|m\/cte))? ?(?:\/ ?mes\b|mensual|quincenal|(?:al|por|cada|a la) (?:mes|quincena)\b)/;
const BUSINESS_MONEY = /\b(?:presupuesto|vent|vend|factur|costo|gasto|arriendo|canon|licencia|suscripcion|consumo|meta|compra|inventario|flete|poliza|impuesto|ahorro|hosting|nube)/;

function hasPrivateFact(text: string): boolean {
  const plain = text.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').replace(/\s+/g, ' ').toLowerCase();
  return PRIVATE_FACTS.some((fact) => fact.test(plain)) || (MONTHLY_PAY.test(plain) && !BUSINESS_MONEY.test(plain));
}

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
  if (hasPrivateFact(line) || [m.body, memoryLine({ ...m, body }), ...beside].some(hasPersonalData)) {
    return 'El texto parece tener datos personales protegidos por la Ley 1581 (pagos, salud, cuentas, sanciones, identificación o dirección de una persona). Quite ese dato.';
  }
  return null;
}
