/**
 * Pure rules of the pharmacovigilance module: how the adverse event form fields map to
 * the inbox columns and the detail sections. No database access, so they are unit tested.
 *
 * The form is configured per company in the workflow editor, so fields are matched by
 * their label (case, accents and spacing ignored), never by id. The same rules serve the
 * technovigilance form (medical devices).
 */
import { VIGILANCE_PROGRAMS, type VigilanceProgram } from './constants';

export type FormValue = {
  label: string;
  value: string | null;
  displayOrder?: number | null;
};

export type InboxSummary = {
  drug: string | null;
  batch: string | null;
  seriousness: string | null;
  serious: boolean;
  eventDate: string | null;
  country: string | null;
};

export type SectionKey = 'origin' | 'patient' | 'event' | 'drug' | 'history' | 'reporter' | 'other';

/** Section titles shown in the detail screen (UI copy). */
export const SECTION_TITLES: Record<SectionKey, string> = {
  origin: 'Origen del reporte',
  patient: 'Datos del paciente',
  event: 'Evento adverso',
  drug: 'Medicamento sospechoso',
  history: 'Historial médico y laboratorio',
  reporter: 'Datos del reportante',
  other: 'Otros datos',
};

export const SECTION_ORDER: SectionKey[] = ['origin', 'patient', 'event', 'drug', 'history', 'reporter', 'other'];

export function normalizeLabel(label: string | null | undefined): string {
  return (label ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[¿?¡!:()*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Label patterns (normalized) for the inbox columns. */
const SUMMARY_LABELS: Record<Exclude<keyof InboxSummary, 'serious'>, RegExp> = {
  // Pharmacovigilance: medicine; technovigilance: product / medical device.
  drug: /^nombre del (medicamento|producto|dispositivo)/,
  batch: /^numero de lote/,
  seriousness: /^(es un evento serio|desenlace del paciente|desenlace final)/,
  eventDate: /^fecha (del evento|de aparicion)/,
  country: /^pais/,
};

/** Answers of the seriousness question that do NOT mean a serious event. */
const NOT_SERIOUS = new Set(['no', 'desconocido', 'no aplica', 'ninguno de los anteriores', '']);

/** A serious event is any answer other than «No» or «Desconocido». */
export function isSeriousAnswer(answer: string | null | undefined): boolean {
  return !NOT_SERIOUS.has(normalizeLabel(answer));
}

export function summarize(values: FormValue[]): InboxSummary {
  const summary: InboxSummary = { drug: null, batch: null, seriousness: null, serious: false, eventDate: null, country: null };
  for (const v of values) {
    const label = normalizeLabel(v.label);
    for (const [key, pattern] of Object.entries(SUMMARY_LABELS) as [keyof typeof SUMMARY_LABELS, RegExp][]) {
      if (summary[key] === null && pattern.test(label) && v.value) summary[key] = v.value;
    }
  }
  summary.serious = summary.seriousness !== null && isSeriousAnswer(summary.seriousness);
  // The reporter's initial classification («Evento serio», «Incidente serio») also flags a possible serious
  // case, even when the outcome answer says otherwise; the team confirms it.
  const initial = values.find((v) => /^clasificacion inicial/.test(normalizeLabel(v.label)) && v.value);
  if (initial && isSeriousClassification(initial.value)) {
    summary.serious = true;
    if (summary.seriousness === null || !isSeriousAnswer(summary.seriousness)) summary.seriousness = initial.value;
  }
  if (summary.eventDate) summary.eventDate = summary.eventDate.slice(0, 10);
  return summary;
}

/** «Evento serio» / «Incidente serio» (not «… no serio», not «Pendiente por clasificar»). */
export function isSeriousClassification(answer: string | null | undefined): boolean {
  const n = normalizeLabel(answer);
  return /\bserio\b/.test(n) && !/\bno serio\b/.test(n);
}

/** Reporter name and e-mail, matched by label (the e-mail is the address used to answer the case). */
export function reporterContact(values: FormValue[]): { name: string | null; email: string | null } {
  let name: string | null = null;
  let email: string | null = null;
  for (const v of values) {
    const label = normalizeLabel(v.label);
    if (!v.value) continue;
    if (!email && /^correo/.test(label)) email = v.value.trim();
    if (!name && /^nombre (completo )?del reportante|^nombre completo$/.test(label)) name = v.value.trim();
  }
  return { name, email };
}

const SECTION_RULES: [SectionKey, RegExp][] = [
  ['origin', /^(pais|municipio|departamento|ciudad)/],
  ['patient', /^(iniciales|edad|peso|talla|estatura|grupo etario|sexo|esta embarazada|diagnostico principal)/],
  [
    'event',
    /^(descripcion del evento|descripcion detallada|fecha del evento|fecha de aparicion|fecha de finalizacion del evento|el evento aun|resultado del evento|es un evento serio|desenlace|clasificacion inicial|tipo de evento|acciones correctivas)/,
  ],
  [
    'drug',
    /^(nombre del (medicamento|producto|dispositivo)|fabricante|indicacion|dosis|frecuencia|fecha de inicio|fecha de finalizacion|via de administracion|especifique otra via|numero de registro|registro sanitario|numero de lote|diluyente|accion tomada|serial|modelo|referencia|version del software|udi|fecha de vencimiento|el dispositivo no tiene|posicion de colocacion|fecha de colocacion|fecha de retiro)/,
  ],
  ['history', /^(antecedentes|medicamentos concomitantes|estudios realizados)/],
  [
    'reporter',
    /^(nombre completo del reportante|nombre del reportante|nombre completo$|profesion|cargo|institucion|nombre de la institucion|nivel de la institucion|direccion de la institucion|hace parte|identificacion del tercero|acta de recepcion|telefono|correo|autorizo|declaro)/,
  ],
];

export function sectionOf(label: string): SectionKey {
  const n = normalizeLabel(label);
  for (const [key, pattern] of SECTION_RULES) if (pattern.test(n)) return key;
  return 'other';
}

/** Section titles that change in technovigilance (medical devices instead of medicines). */
const TECHNOVIGILANCE_TITLES: Partial<Record<SectionKey, string>> = {
  event: 'Evento o incidente',
  drug: 'Dispositivo médico involucrado',
};

/** Groups the answered fields by section, keeping the form order inside each section. */
export function groupBySection(
  values: FormValue[],
  program: VigilanceProgram = 'pharmacovigilance'
): { key: SectionKey; title: string; fields: { label: string; value: string }[] }[] {
  const titles = program === 'technovigilance' ? { ...SECTION_TITLES, ...TECHNOVIGILANCE_TITLES } : SECTION_TITLES;
  const sorted = [...values].sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
  const groups = new Map<SectionKey, { label: string; value: string }[]>();
  for (const v of sorted) {
    if (v.value === null || v.value === '') continue;
    const key = sectionOf(v.label);
    const list = groups.get(key) ?? [];
    list.push({ label: v.label, value: v.value });
    groups.set(key, list);
  }
  return SECTION_ORDER.filter((k) => groups.has(k)).map((k) => ({ key: k, title: titles[k], fields: groups.get(k)! }));
}

/**
 * Minimal description stored in requests_general for a vigilance report.
 * The full answers stay in request_form_value and are only shown inside the module.
 */
export function minimalDescription(
  summary: Pick<InboxSummary, 'drug' | 'seriousness'>,
  program: VigilanceProgram = 'pharmacovigilance'
): string {
  const tv = program === 'technovigilance';
  const parts = [tv ? 'Reporte de tecnovigilancia recibido por formulario web.' : 'Reporte de evento adverso recibido por formulario web.'];
  if (summary.drug) parts.push(`${tv ? 'Producto' : 'Medicamento'}: ${summary.drug.slice(0, 200)}.`);
  if (summary.seriousness) parts.push(`¿Evento serio?: ${summary.seriousness.slice(0, 120)}.`);
  parts.push(`Los datos completos están en el módulo ${VIGILANCE_PROGRAMS[program].moduleTitle}.`);
  return parts.join(' ');
}
