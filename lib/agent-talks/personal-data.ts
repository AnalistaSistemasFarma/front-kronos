/**
 * Personal data never travels between agents: pay, payroll, health, bank accounts, discipline, identity numbers and home addresses.
 * No permission, no general permission and no person can lift it. This filter reads the text, so it is the second barrier: the first
 * ones are the closed areas and the policy of the agent that answers. It prefers to refuse a good question than to let a bad one pass.
 * The runtime of the agents has the same rules: change both.
 */

const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const ALWAYS: readonly RegExp[] = [
  /\bsalari(?:o|os|al|ales)\b|\bsueldos?\b|\bremuneraci(?:on|ones)\b|\bcuanto\s+(?:gana|ganan|devenga|devengan)\b/,
  // eslint-disable-next-line security/detect-unsafe-regex -- fixed pattern over a text of limited length; the test measures it
  /\bcuanto\s+(?:se\s+)?les?\s+pagan?\b/,
  /\bdesprendibles?\b|\bcolillas?\s+de\s+pago\b|\bprestaciones\s+sociales\b|\bcesantias\b/,
  /\bincapacidad(?:es)?\b|\bincapacitad[oa]s?\b|\bhistorias?\s+clinicas?\b|\bexamen(?:es)?\s+(?:medicos?|ocupacional(?:es)?)\b|\bestado\s+de\s+salud\b|\benfermedad(?:es)?\s+de\b/,
  /\bproces(?:o|os)\s+disciplinari(?:o|os)\b|\bllamados?\s+de\s+atencion\b|\bsancion(?:es)?\s+disciplinarias?\b|\bdescargos\s+de\b/,
  /\bcedulas?\b|\b(?:numero|documento)s?\s+de\s+identi(?:dad|ficacion)\b|\bdireccion\s+de\s+(?:residencia|la\s+casa|su\s+casa)\b|\bdonde\s+vive\b/,
  /\bsalar(?:y|ies)\b|\bpayslips?\b|\bmedical\s+(?:record|leave)s?\b|\bhome\s+address\b/,
  // "C.C. 79.123.456". A cost center has fewer digits.
  // eslint-disable-next-line security/detect-unsafe-regex -- fixed pattern over a text of limited length; the test measures it
  /\bc\.?\s?c\.?\s*(?:n(?:o|ro|um)?[.°º]*|#|:)?\s*(?:\d{1,4}(?:[.,\s']\d{3}){2,3}|\d{7,10})\b/,
];
/** Words with a normal business use: refused only near a person. */
// eslint-disable-next-line security/detect-unsafe-regex -- fixed pattern over a text of limited length; the test measures it
const NEAR_PERSON = /\b(?:nominas?|honorarios|bonificaci(?:on|ones)|bonos?|comision(?:es)?|compensaci(?:on|ones)|liquidaci(?:on|ones)|embargos?|deducci(?:on|ones)|sancion(?:es)?|diagnosticos?|cuentas?\s+(?:bancarias?|de\s+ahorros)|numeros?\s+de\s+(?:la\s+)?cuentas?|ingresos?\s+mensual(?:es)?|suspend(?:ieron|io|ido|ida|idos|idas)|suspension(?:es)?|payroll|bank\s+accounts?)\b/g;
/** Something done to one person: "le pagamos a Juan". */
const DONE_TO = /\b(?:pag(?:amos|aron|aban|ar)|suspendi(?:eron|o)|despidi(?:eron|o)|sancion(?:aron|o)|embarg(?:aron|o))\s+a\s+/g;
/** Starts of the words for a person. */
const PEOPLE = /^(?:emplead|trabajador|colaborador|funcionari|persona|employee|jefe|gerente|director|vendedor|analista)/;
const ABOUT_ONE = /\bcuanto (?:le|se le)\b|\b(?:cada|de) (?:uno|quien|el|ella|ellos)\b/;
const WINDOW = 120;

const list = (words: string) => new Set(words.split(' '));
/** Common first names, without accents: they find a person in lower case and in a text that is all in capitals. */
const FIRST_NAMES = list(
  'adriana alejandra alejandro alexander ana andrea andres angela angelica antonio beatriz blanca camila camilo carlos carmen carolina catalina cesar claudia cristian cristina daniel daniela david diana diego edgar edwin elena elizabeth ernesto esteban fabian felipe fernanda fernando francisco gabriel gabriela german gloria gonzalo guillermo gustavo hector hernan hugo ivan jaime javier jennifer jhon john jorge jose juan juana julian juliana julio karen laura leidy leonardo liliana lina luis luisa luz manuel marcela marcos margarita maria mariana mario martha mateo mauricio miguel monica natalia nelson nicolas oscar pablo paola patricia paula pedro rafael ramiro ricardo roberto rodrigo rosa ruben sandra santiago sara sebastian sergio silvia sofia sonia teresa valentina veronica victor viviana william wilson yolanda',
);
/** A name with one of these words is a company, a bank or an institution. */
const COMPANY = list(
  'sa sas ltda cia inc corp llc eps ips laboratorio laboratorios clinica clinicas hospital hospitales banco bancolombia davivienda bbva colpatria bogota occidente popular drogueria droguerias farmacia farmacias distribuidora distribuciones comercializadora industrias inversiones grupo fundacion cooperativa universidad ministerio alcaldia secretaria caja seguros transportes logistica pharma pharmaceuticals gss olp onelatam farmalogica ryan abamia kelab meditrack colombia',
);
/** Capitalized words that are not a name: the start of a sentence, a title or a month. */
const NOT_NAMES = list(
  'a al ante bajo cada como con cual cuales cuando cuanto cuantos de del desde donde e el en entre es esta este hay la las los lo mas no o para pero por que se segun si sin sobre su sus un una y ya total totales empresa empresas area areas ventas venta compras compra orden ordenes pedido pedidos cliente clientes proveedor proveedores factura facturas importacion aduana producto productos articulo articulos lote lotes comercial comerciales mes ano dia periodo enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre pago pagos valor valores numero cuenta cuentas gasto gastos costo costos presupuesto resumen detalle informe reporte tema proyecto proyectos nomina nominas honorarios electronica bonificacion bonificaciones bono bonos comision comisiones compensacion compensaciones liquidacion liquidaciones embargo embargos deduccion deducciones sancion sanciones diagnostico diagnosticos ingreso ingresos mensual mensuales suspension suspendieron bancaria bancarias contable contables cop usd iva',
);

interface Word { text: string; plain: string; index: number }
// eslint-disable-next-line security/detect-unsafe-regex -- fixed pattern over a text of limited length; the test measures it
const wordsOf = (original: string): Word[] => [...original.matchAll(/[\p{L}]+(?:\.[\p{L}]+)*/gu)].map((m) => ({ text: m[0], plain: fold(m[0]).replace(/\./g, ''), index: m.index }));
const capital = (w: Word) => /^\p{Lu}/u.test(w.text) && w.plain.length > 1 && !NOT_NAMES.has(w.plain);

/** A person in this piece: a common first name, or two capitalized words after "de", "a" or "para". Companies do not count. */
function namesSomebody(original: string): boolean {
  const words = wordsOf(original);
  for (let i = 0; i < words.length; i += 1) {
    // The words that go together with only spaces between them.
    let end = i;
    while (end < words.length && capital(words[end]) && (end === i || /^[ \t]+$/.test(original.slice(words[end - 1].index + words[end - 1].text.length, words[end].index)))) end += 1;
    const group = words.slice(i, Math.max(end, i + 1));
    const before = words[i - 1]?.plain ?? '';
    const after = words[end]?.plain ?? '';
    if (!group.some((w) => COMPANY.has(w.plain)) && !COMPANY.has(after) && !COMPANY.has(before)) {
      if (group.some((w, n) => FIRST_NAMES.has(w.plain) && !['san', 'santa', 'santo'].includes(n ? group[n - 1].plain : before))) return true;
      if (group.length > 1 && ['de', 'del', 'a', 'para', 'senor', 'senora'].includes(before)) return true;
    }
    i = Math.max(end - 1, i);
  }
  return false;
}

const aboutPeople = (folded: string) => ABOUT_ONE.test(folded.replace(/\s+/g, ' ')) || (folded.match(/[a-z]+/g) ?? []).some((word) => PEOPLE.test(word));

export function hasPersonalData(raw: string): boolean {
  // Compose first, so that the positions of the original and of the folded text agree.
  const original = raw.normalize('NFC');
  const text = fold(original);
  if (ALWAYS.some((pattern) => pattern.test(text))) return true;
  if ([...text.matchAll(DONE_TO)].some((m) => namesSomebody(original.slice(m.index, m.index + m[0].length + 60)))) return true;
  return [...text.matchAll(NEAR_PERSON)].some((m) => {
    const from = Math.max(0, m.index - WINDOW);
    const to = m.index + m[0].length + WINDOW;
    return aboutPeople(text.slice(from, to)) || namesSomebody(original.slice(from, to));
  });
}
