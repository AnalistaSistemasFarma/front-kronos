import rules from './personal-data-rules.json';

/**
 * Personal data never travels between agents: pay, payroll, health, bank accounts, discipline, identity numbers and home addresses.
 * No permission, no general permission and no person can lift it. This filter reads the text, so it is the second barrier: the first
 * ones are the closed areas and the policy of the agent that answers.
 *
 * It looks for the direct link between a term ("comision") and a person. In doubt it refuses.
 * The runtime of the agents has the same filter: change both. The words and the patterns are in personal-data-rules.json, and the
 * phrases of the tests in __tests__/personal-data-phrases.json. The runtime has the same two files, byte by byte.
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
  readonly original: string;
  readonly folded: string;
  readonly words: Word[] = [];
  readonly kinds: Kind[];
  private readonly shouts: boolean;

  constructor(raw: string) {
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

export function hasPersonalData(raw: string): boolean {
  const text = new Reading(raw);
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
    text.find(LINKED).some((m) => isLinked(text, m))
  );
}
