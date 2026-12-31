import rules from './personal-data-rules.json';

/**
 * Personal data never travels between agents: pay, payroll, health, bank accounts, discipline, identity numbers and home addresses.
 * No permission, no general permission and no person can lift it.
 *
 * This is the second barrier. The first one is the filter of the runtime of the agents: it is wider, it also reads the records before the
 * agent writes, and it can refuse a text that this one allows. Only two files are the same in both places, byte by byte:
 * personal-data-rules.json and __tests__/personal-data-phrases.json. Change them together. The code of the two filters is different.
 *
 * It looks for the direct link between a term ("comision") and a person. In doubt it refuses.
 */

const pattern = (source: string, flags = '') => new RegExp(source, flags); // eslint-disable-line security/detect-non-literal-regexp -- the source is a file of this repository
const every = (source: string) => pattern(source, 'g');
const list = (words: string) => new Set(words.split(' '));

const ALWAYS = rules.always.map((p) => pattern(p));
const UNLESS = rules.unless.map((r) => ({ term: every(r.term), fine: r.except ? pattern(r.except) : null, near: r.near ? pattern(r.near) : null, jobs: r.jobs }));
const NUMBERS = [every(rules.id_number), every(rules.tax_number)];
const [LINKED, DIRECT, DONE_TO, HOW_MUCH] = [rules.linked, rules.direct, rules.done_to, rules.how_much].map(every);
const [EARNS, RECEIVES, PAYS, LIVES] = [rules.earns, rules.receives, rules.pays, rules.lives].map(every);
const [ONLY_NAMES, RECEIVED, ADDRESS, AMOUNT] = [rules.only_names, rules.received, rules.address, rules.amount].map((p) => pattern(p));
const AREA = every(rules.area);
const [MONTHLY, ABOUT_ONE, JOB] = [rules.monthly, rules.about_one, rules.job].map((p) => pattern(p));
const [PARTIES, BUSINESS, LINKS, SKIP] = [rules.parties, rules.business, rules.links, rules.skip].map(list);
const [FULL_COMPANIES, COMPANY, SAINTS, PLAIN_WORDS] = [rules.full_companies, rules.companies, rules.saints, rules.plain_words].map(list);
const [NOT_NAMES, FIRST_NAMES] = [rules.not_names, rules.first_names].map(list);

const ARTICLES = new Set(['el', 'la', 'los', 'las', 'the']);
/** What goes between a person and the company of this person. */
const JOINS = new Set(['at', 'con', 'de', 'del', 'en', 'for', 'from', 'of', 'para', 'por']);

/** How far a term looks, in words. */
const FORWARD = 25;
const BACKWARD = 10;
/* eslint-disable security/detect-unsafe-regex -- fixed patterns over a text of limited length; the test measures them */
const WORD = /\p{L}+(?:\.\p{L}+)*/gu;
const SPACED = /(?<![\p{L}\p{N}])(?:\p{L}[ .\-_]){3,}\p{L}(?![\p{L}\p{N}])/gu;
/* eslint-enable security/detect-unsafe-regex */
/** "J. Perez" reads as "Perez". */
const INITIAL = /(?<![\p{L}\p{N}])[A-ZÁÉÍÓÚÑ]\. ?(?=[A-ZÁÉÍÓÚÑ]\p{L}{2})/gu;
const END = /[;?!¿¡]|\.(?= |$)/;

/** Lower case without accents. The length does not change, so the positions agree. */
const fold = (text: string) => Array.from({ length: text.length }, (_, i) => text[i].normalize('NFD')[0].toLowerCase()[0]).join('');
const clean = (raw: string) => raw.normalize('NFKC').replace(/[\p{M}\p{Cf}]/gu, '').replace(/\s+/g, ' ').replace(SPACED, (m) => m.replace(/[ .\-_]/g, '')).replace(INITIAL, '');

/** What a word is: a company, the name of a person, or one unknown capitalized word after "de" or "a". */
type Kind = 'company' | 'name' | 'one' | '';
interface Word { plain: string; start: number; end: number; capital: boolean; sentence: number; colon: boolean }
type Found = RegExpMatchArray & { index: number };

class Reading {
  readonly raw: string;
  readonly original: string;
  readonly folded: string;
  readonly words: Word[] = [];
  readonly kinds: Kind[];
  private readonly shouts: boolean;

  constructor(raw: string) {
    this.raw = raw;
    this.original = clean(raw);
    this.folded = fold(this.original);
    this.shouts = this.original === this.original.toUpperCase();
    let last = 0;
    let sentence = 0;
    for (const m of this.original.matchAll(WORD)) {
      const between = this.original.slice(last, m.index);
      if (END.test(between)) sentence += 1;
      const plain = fold(m[0]).replace(/\./g, '');
      last = m.index + m[0].length;
      this.words.push({ plain, start: m.index, end: last, capital: /^\p{Lu}/u.test(m[0]) && !NOT_NAMES.has(plain), sentence, colon: between.includes(':') });
    }
    this.kinds = this.readKinds();
  }

  find(shape: RegExp): Found[] {
    return [...this.folded.matchAll(shape)] as Found[];
  }

  private near(i: number, j: number) {
    return this.original.slice(this.words[i].end, this.words[j].start) === ' ';
  }

  private readKinds(): Kind[] {
    const { words } = this;
    const kinds: Kind[] = [];
    while (kinds.length < words.length) {
      const i = kinds.length;
      let end = i + 1;
      if (FULL_COMPANIES.has(words[i].plain)) {
        // Directly after the name of a person it is a surname.
        kinds.push(i > 0 && kinds[i - 1] === 'name' && this.near(i - 1, i) ? 'name' : 'company');
        continue;
      }
      while (words[i].capital && end < words.length && words[end].capital && !FULL_COMPANIES.has(words[end].plain) && this.near(end - 1, end)) end += 1;
      const kind = this.kindOf(i, end);
      for (let n = i; n < end; n += 1) kinds.push(kind);
    }
    return kinds;
  }

  private kindOf(i: number, end: number): Kind {
    const { words } = this;
    const group = words.slice(i, end).map((w) => w.plain);
    const before = i > 0 && this.near(i - 1, i) ? words[i - 1].plain : '';
    const after = end < words.length && this.near(end - 1, end) ? words[end].plain : '';
    const partOfCompany = (w: string) => COMPANY.has(w) && !FULL_COMPANIES.has(w);
    if (group.some((w) => COMPANY.has(w)) || ((FIRST_NAMES.has(group[0]) || words[i].capital) && (partOfCompany(before) || partOfCompany(after)))) return 'company';
    const surname = after !== '' && words[end].capital;
    if (group.some((w, n) => FIRST_NAMES.has(w) && !SAINTS.has(n ? group[n - 1] : before) && (words[i + n].capital || !PLAIN_WORDS.has(w) || surname))) return 'name';
    if (!words[i].capital) return '';
    const linked = LINKS.has(before);
    if (group.length > 1) return linked || words[i].colon ? 'name' : '';
    return linked && !this.shouts && group[0].length > 1 ? 'one' : '';
  }

  /** The first word at or after this position. */
  at(position: number): number {
    let low = 0;
    let high = this.words.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.words[middle].start < position) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  /** The words after a position, in the same sentence. */
  after(position: number, everywhere = false): number[] {
    const first = this.at(position);
    return this.sameSentence(first, Math.min(first + FORWARD, this.words.length), 1, everywhere);
  }

  /** The words before a position, the nearest one first. */
  before(position: number, everywhere = false): number[] {
    const first = this.at(position) - 1;
    return this.sameSentence(first, Math.max(first - BACKWARD, -1), -1, everywhere);
  }

  private sameSentence(first: number, end: number, step: 1 | -1, everywhere: boolean): number[] {
    const found: number[] = [];
    // The sentence of the word that covers or precedes the position.
    const sentence = this.words[step === 1 ? first - 1 : first]?.sentence ?? 0;
    for (let i = first; i !== end && (everywhere || this.words[i].sentence === sentence); i += step) found.push(i);
    return found;
  }

  sentence(position: number): number[] {
    return [...this.before(position), ...this.after(position)];
  }

  slice(words: number[]): string {
    return words.length ? this.folded.slice(this.words[Math.min(...words)].start, this.words[Math.max(...words)].end) : '';
  }

  /** Which of these words, the nearest one first, say the area of a person: "del area comercial". */
  areaWords(behind: number[]): Set<number> {
    if (behind.length === 0) return new Set();
    const start = this.words[behind[behind.length - 1]].start;
    const areas = [...this.folded.slice(start, this.words[behind[0]].end).matchAll(AREA)].map((m) => [start + m.index, start + m.index + m[0].length]);
    return new Set(behind.filter((i) => areas.some(([from, to]) => this.words[i].start >= from && this.words[i].end <= to)));
  }

  job(i: number) {
    return JOB.test(this.words[i].plain);
  }

  name(i: number) {
    return this.kinds[i] === 'name';
  }

  /** The word before this one, without the articles. */
  leading(at: number): string {
    let i = at - 1;
    while (i >= 0 && ARTICLES.has(this.words[i].plain)) i -= 1;
    return i >= 0 ? this.words[i].plain : '';
  }

  /** The name of a customer or of a supplier. */
  party(at: number) {
    let i = at;
    while (i > 0 && this.words[i - 1].capital && this.kinds[i - 1] === this.kinds[i]) i -= 1;
    return i > 0 && PARTIES.has(this.words[i - 1].plain);
  }
}

const endOf = (m: Found) => m.index + m[0].length;

/** The term belongs to a person: "comision de Juan", "Juan recibio un bono", "nomina por empleado". */
function isLinked(text: Reading, m: Found): boolean {
  const onlyNames = ONLY_NAMES.test(m[0]);
  const from = endOf(m);
  const everywhere = AMOUNT.test(text.folded.slice(from, from + 40));
  const ahead = text.after(from, everywhere);
  let company = false;
  for (const [n, i] of ahead.entries()) {
    const kind = text.kinds[i];
    const { plain, start } = text.words[i];
    if (kind === 'name' || (kind === 'one' && !onlyNames)) return true;
    if (text.job(i) && !(company && text.folded.slice(from, start).includes(','))) return true;
    // The name of a customer or of a supplier can be a person.
    if (PARTIES.has(plain)) return n + 1 < ahead.length && text.name(ahead[n + 1]);
    if (kind === 'company') company = true;
    // The term is about the business, unless the business belongs to a person: "liquidacion de impuestos de Juan".
    else if (BUSINESS.has(plain)) return ahead.slice(n + 1).some((j) => text.name(j) && ['de', 'del'].includes(text.words[j - 1].plain));
  }
  const behind = text.before(m.index, everywhere);
  const received = behind.some((i) => RECEIVED.test(text.words[i].plain));
  const together = everywhere && text.before(m.index).some((i) => text.name(i) && !text.party(i));
  if (together || (received || !company) && behind.some((i) => text.name(i) && !text.party(i))) return true;
  if (received && behind.some((i) => text.job(i))) return true;
  return !company && ABOUT_ONE.test(text.slice(text.sentence(m.index)));
}

/** "Cuanto le pagan a ...": it passes only when the first thing it names is the business and no person follows. */
function asksHowMuch(text: Reading, m: Found): boolean {
  const ahead = text.after(endOf(m)).filter((i) => !SKIP.has(text.words[i].plain));
  if (ahead.length === 0) return true;
  const first = text.words[ahead[0]].plain;
  if (text.kinds[ahead[0]] !== 'company' && !PARTIES.has(first) && !BUSINESS.has(first)) return true;
  return ahead.some((i) => text.name(i) || text.job(i));
}

/** "Suspendieron a Juan": the first thing after the verb is a person. */
function doneTo(text: Reading, m: Found): boolean {
  const first = text.after(endOf(m)).find((i) => text.kinds[i] === 'name' || text.job(i) || text.kinds[i] === 'company' || !SKIP.has(text.words[i].plain));
  return first !== undefined && (text.name(first) || text.job(first));
}

const saysPay = (said: string) => AMOUNT.test(said) || MONTHLY.test(said);

/** "Le pagamos 4 millones a Juan". */
function isPaid(text: Reading, m: Found): boolean {
  const ahead = text.after(endOf(m));
  return ahead.some((i) => text.name(i)) && saysPay(text.folded.slice(endOf(m), text.words[ahead[ahead.length - 1]].end + 30));
}

/**
 * A person goes just before the verb: "Juan gana ...". A company between them does not end the search: "Juan, de Bayer, gana ...".
 * With an amount, the area of the person does not count either: "Juan, del area comercial, gana 5 millones".
 * The company is the subject in "el gerente dice que Bayer gana ...".
 */
function personDoes(text: Reading, m: Found, sure: boolean): boolean {
  const paid = saysPay(text.folded.slice(endOf(m), endOf(m) + 60));
  const behind = text.before(m.index);
  const area = paid ? text.areaWords(behind) : new Set<number>();
  let company = false;
  let joined = false;
  let others = 0;
  for (const i of behind) {
    if (area.has(i)) continue;
    if (text.kinds[i] === 'company') {
      const before = text.leading(i);
      if (before === 'que' && !text.folded.slice(text.words[i].end, m.index).includes(',') && behind.slice(0, behind.indexOf(i)).every((j) => text.kinds[j] === 'company')) return false;
      company = true;
      joined = JOINS.has(before);
      continue;
    }
    const close = others < 3;
    if (text.name(i) || text.job(i)) return company ? (paid && (close || joined)) || (sure && close && joined) : sure || paid;
    if (text.words[i].capital && close) return paid;
    if (!company || !SKIP.has(text.words[i].plain)) others += 1;
    if (others >= 3 && !joined) return false;
  }
  return false;
}

/** An identity number of Colombia has up to 8 digits, or 10 that start with 1. A company has 9, and a check digit. */
function ofAPerson(number: string): boolean {
  const digits = number.replace(/\D/g, '');
  return digits.length <= 8 || (digits.length === 10 && digits.startsWith('1'));
}

function exceptPersonal(text: Reading, rule: (typeof UNLESS)[number]): boolean {
  return text.find(rule.term).some((m) => {
    const around = text.sentence(m.index);
    const fine = rule.fine ? rule.fine.test(text.folded.slice(m.index, m.index + 100)) : rule.near!.test(text.slice(around));
    return !fine || around.some((i) => text.name(i) || (rule.jobs && text.job(i)));
  });
}

const TITLE = String.raw`(?:(?:el|la|un|una) )?(?:(?:sr|sra|srta|dr|dra)\.? |(?:senor|senora|senorita|doctor|doctora|empleado|empleada|trabajador|trabajadora|funcionario|funcionaria|colaborador|colaboradora|paciente) )?`;
const PATIENT = every(String.raw`\b(?:pacientes?|pte|pcte)\b[\s:.,(\-–|"*_]{0,4}${TITLE}`);
/** Customer service is also the name of an area, and a person of the area can approve a purchase. */
const PATIENT_AREA = 'atencion al ';
/** "Lider de seguridad del paciente: Juan Perez" gives the person of the area. */
const PATIENT_SAFETY = pattern('(?:lider|responsable|coordinador|coordinadora|jefe|jefa|referente) (?:de |del )?(?:la )?seguridad del $');
/** The lines and cells that have only the area and its person, as `Reading` reads them. A line that goes on in the next one does not count. */
function safetyLines(raw: string): Set<string> {
  const lines = raw.split(/[\n\r\u2028\u2029]+/).filter((line) => line.trim());
  return new Set(
    lines.flatMap((line, n) =>
      line.length > 300 || /^\s*\p{Ll}/u.test(lines[n + 1] ?? '')
        ? []
        : line.split('|').map((cell) => fold(clean(cell)).replace(/^[ *_-]+/, '').replace(/[ *_.]+$/, '').replace(/^(?:el|la) /, '')),
    ),
  );
}
/** The person goes first: "Juan Perez, paciente de oncologia", "Juan Perez es paciente de Bayer". */
const IS_PATIENT = every(String.raw`(?:, ?| es (?:un |una )?| \()paciente\b`);
const APPROVED = pattern('^ aprobo (?:la compra|el pedido|el descuento|el precio|el cupo)\\b');
const HARASSED = every(`\\bacoso (?:laboral |sexual )?(?:en contra de|por parte de|contra|hacia|por|del|de|al|a) ${TITLE}`);
const DISMISSED = every(`\\bterminacion (?:unilateral )?(?:del|de) contrato (?:laboral |de trabajo )?(?:del|de|con|al|a) ${TITLE}`);
/** With an amount near the person. */
const AGREED = every(`\\b(?:contratos? (?:laboral |de trabajo |de prestacion de servicios )?|prestamos? )(?:del|de|con|para|al|a) ${TITLE}`);

const COMPACT_DATE = /^20[23]\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;
/** A number just after a person. */
const LOOSE_NUMBER = every(String.raw`([ ,(:\-–|]{1,4})(?:identificad[oa] con (?:el )?(?:numero |no\.? )?)?(\d{1,3}(?:[.,']\d{3}){2,3}|\d{7,10})(?![\d%]| ?(?:%|pesos|cop\b|unidades))`);
/** The number is of the document that comes just before the person: "factura de Luis Gomez 71345678". */
const DOCUMENT_OF = pattern(String.raw`\b(?:orden(?:es)?|oc|op|pedido|factura|notas? (?:credito|debito)|solicitud|remision|entrega|cotizacion|oferta|ticket|caso|radicado|guia|contrato)(?: de (?:compra|venta|entrega|servicio))?(?: (?:del|de|al|a|para|cliente|proveedor)){0,3} $`);

const AMOUNT_CELL = pattern(String.raw`^(?:\$|cop)? ?(?:\d{1,3}(?:[.,']\d{3})+(?:[.,]\d{1,2})?|\d{6,9})(?: cop)?$`, 'i');
const PATIENT_COLUMN = pattern('\\bpacientes?\\b', 'i');
/** With one of these columns the amounts are of the business. */
const BUSINESS_COLUMN = pattern('^(?:vendedor|cliente|proveedor|comprador)', 'i');
/** The same, unless the other columns are about pay, loans or identity. */
const WORK_COLUMN = pattern(
  '^(?:(?:nombres? (?:del? )?|top )(?:vendedor|cliente|proveedor|comprador)|responsable|solicitante|solicit[oó]|asesor|ejecutiv|representante|aprobad|aprob[oó]|cread|tercero|raz[oó]n social|empleado de ventas|socio de negocio)',
  'i',
);
const PRIVATE_COLUMN = pattern('pr[eé]stamo|anticipo|vacacion|b[aá]sico|pago|neto|salari|sueldo|bono|comisi[oó]n|devengad|deduc|n[oó]mina|embargo|documento|identi|c[eé]dula|cuenta|celular|tel[eé]fono|libranza|indemniza|incentivo|auxilio|descuento|deuda|retenci[oó]n|rodamiento|asignaci[oó]n|(?<!(?:venta|facturaci[oó]n|compra|consumo)s? )mensual|^(?:id|doc)\\b|^$|^n(?:[uú]mero|ro|o)?[.°º]?$|^c\\.? ?c\\.?$', 'i');
const STAFF_COLUMN = pattern('^(?:nombres?|emplead|trabajador|colaborador|funcionari|persona|beneficiari|titular|integrante|auxiliar|operari)', 'i');
/** The number of the row is the number of a document. */
const DOCUMENT_COLUMN = pattern('^(?:n(?:[uú]mero|ro|o)?[.°º]? (?:de )?)?(?:la )?(?:orden|oc|op|pedido|factura|nota cr[eé]dito|solicitud|caso|ticket|remisi[oó]n|entrega|cotizaci[oó]n|oferta|radicado|gu[ií]a)\\b', 'i');
const NUMBER_COLUMN = /^(?:n[uú]mero|n(?:ro|o)?[.°º]?|id|doc(?:umento)?|c\.? ?c\.?|)$/i;
const NUMBER_CELL = /^\d{7,10}$/;
const ROW_NUMBER = /^\d{1,3}$/;

/** The words of the name that starts exactly here. Without a known first name, two capitalized words are enough for a patient. */
function nameAt(text: Reading, position: number, patient = false): number[] {
  const first = text.at(position);
  if (text.words[first]?.start !== position) return [];
  const kind = text.kinds[first];
  if (kind !== 'name' && !(patient && kind !== 'company')) return [];
  let end = first;
  while (end < first + 8 && text.words[end]?.capital && text.kinds[end] === kind && (end === first || text.words[end].start === text.words[end - 1].end + 1)) end += 1;
  if (kind === 'name') return Array.from({ length: Math.max(end - first, 1) }, (_, n) => first + n);
  return end - first > 1 ? Array.from({ length: end - first }, (_, n) => first + n) : [];
}

function namesPatient(text: Reading): boolean {
  let alone: Set<string> | null = null;
  return text.find(PATIENT).some((m) => {
    const name = nameAt(text, endOf(m), !m[0].startsWith('pacientes'));
    if (name.length === 0) return false;
    const area = text.folded.endsWith(PATIENT_AREA, m.index);
    const { end } = text.words[name[name.length - 1]];
    const role = m[0].includes(':') ? PATIENT_SAFETY.exec(text.folded.slice(Math.max(m.index - 60, 0), m.index)) : null;
    if (role && (alone ??= safetyLines(text.raw)).has(text.folded.slice(m.index - role[0].length, end))) return false;
    return !(area && APPROVED.test(text.folded.slice(end, end + 40)));
  }) || text.find(IS_PATIENT).some((m) => {
    const last = text.at(m.index) - 1;
    return last >= 0 && text.name(last) && text.words[last].end === m.index;
  });
}

function agreedWithPerson(text: Reading, m: Found): boolean {
  const from = endOf(m);
  return nameAt(text, from).length > 0 && AMOUNT.test(text.folded.slice(from, from + 90).split(/[;|]|\. /)[0]);
}

/** "Pedro Quintero 1020456789". */
function numberOfPerson(text: Reading, m: Found): boolean {
  let i = text.at(m.index) - 1;
  const [, gap, number] = m;
  if (i < 0 || !text.name(i) || text.words[i].end !== m.index || !ofAPerson(number) || number.endsWith('000') || (COMPACT_DATE.test(number) && !m[0].includes('identificad'))) return false;
  // After these signs a short number with separators is an amount.
  if (/[:|–-]/.test(gap) && number.replace(/\D/g, '').length < 10 && (gap.includes('|') || /\D/.test(number))) return false;
  while (i > 0 && text.name(i - 1) && text.words[i].start === text.words[i - 1].end + 1) i -= 1;
  const { start } = text.words[i];
  return m[0].includes('identificad') || !DOCUMENT_OF.test(text.folded.slice(Math.max(start - 60, 0), start));
}

function isOnlyName(cell: string): boolean {
  if (cell.length > 80 || /\d/.test(cell)) return false;
  const { words, kinds } = new Reading(cell);
  return kinds.includes('name') && words.every((w, i) => kinds[i] === 'name' || JOINS.has(w.plain) || ARTICLES.has(w.plain));
}

/** A table with a column of patients, or with rows that have only a person and an amount. */
function tableOfPeople(raw: string): boolean {
  let header: string[] | null = null;
  let patients = -1;
  for (const line of raw.normalize('NFKC').split(/\r?\n/)) {
    if (!/[|\t]/.test(line)) {
      header = null;
      continue;
    }
    const cells = line.split(line.includes('|') ? '|' : '\t').map((c) => c.replace(/[*_]/g, '').trim());
    if (header === null) {
      header = cells;
      patients = cells.findIndex((c) => PATIENT_COLUMN.test(c));
    } else if (patients >= 0 && isOnlyName(cells[patients] ?? '')) {
      return true;
    }
    const named = cells.findIndex((cell) => isOnlyName(cell));
    if (named < 0) continue;
    const title = header[named] ?? '';
    const isPrivate = header.some((c, column) => column !== named && cells[column] && !ROW_NUMBER.test(cells[column]) && PRIVATE_COLUMN.test(c));
    if (BUSINESS_COLUMN.test(title) || (WORK_COLUMN.test(title) && !isPrivate)) continue;
    if (!isPrivate && !STAFF_COLUMN.test(title) && cells.some((cell, column) => /\d/.test(cell) && DOCUMENT_COLUMN.test(header![column] ?? ''))) continue;
    if (cells.some((cell, column) => cell && NUMBER_CELL.test(cell) && ofAPerson(cell) && NUMBER_COLUMN.test(header![column] ?? ''))) return true;
    const filled = cells.flatMap((cell, column) => (cell && !ROW_NUMBER.test(cell) ? [{ cell, column }] : []));
    if (filled.length !== 2 || !filled.some((c) => AMOUNT_CELL.test(c.cell))) continue;
    if (filled.some((c) => c.column === named)) return true;
  }
  return false;
}

/** A person just after or just before what makes the text personal. */
function namesPerson(text: Reading): boolean {
  return (
    namesPatient(text) ||
    [HARASSED, DISMISSED].some((p) => text.find(p).some((m) => nameAt(text, endOf(m)).length > 0)) ||
    text.find(AGREED).some((m) => agreedWithPerson(text, m)) ||
    text.find(LOOSE_NUMBER).some((m) => numberOfPerson(text, m))
  );
}

export function hasPersonalData(raw: string): boolean {
  const text = new Reading(raw);
  // Agents answer in Markdown: the marks around a name do not separate it from its label.
  const unmarked = raw.replace(/[*`]|\b_|_\b/g, '');
  const plain = unmarked === raw ? text : new Reading(unmarked);
  const { folded } = text;
  return (
    ALWAYS.some((p) => p.test(folded)) ||
    NUMBERS.some((p) => text.find(p).some((m) => ofAPerson(m[1]))) ||
    UNLESS.some((rule) => exceptPersonal(text, rule)) ||
    text.find(DIRECT).map((m) => text.at(endOf(m))).some((i) => i < text.words.length && (text.name(i) || text.job(i))) ||
    text.find(HOW_MUCH).some((m) => asksHowMuch(text, m)) ||
    text.find(DONE_TO).some((m) => doneTo(text, m)) ||
    text.find(EARNS).some((m) => personDoes(text, m, true)) ||
    text.find(RECEIVES).some((m) => personDoes(text, m, false)) ||
    text.find(PAYS).some((m) => isPaid(text, m)) ||
    text.find(LIVES).some((m) => ADDRESS.test(folded.slice(endOf(m), endOf(m) + 40)) || text.before(m.index).some((i) => text.name(i))) ||
    text.find(LINKED).some((m) => isLinked(text, m)) ||
    namesPerson(text) ||
    (plain !== text && namesPerson(plain)) ||
    tableOfPeople(raw)
  );
}
