/**
 * Pure rules of the pharmacovigilance module: how the adverse event form fields map to
 * the inbox columns and the detail sections. No database access, so they are unit tested.
 *
 * The form is configured per company in the workflow editor, so fields are matched by
 * their label (case, accents and spacing ignored), never by id.
 */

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
  drug: /^nombre del medicamento/,
  batch: /^numero de lote/,
  seriousness: /^es un evento serio/,
  eventDate: /^fecha del evento/,
  country: /^pais/,
};

/** Answers of «¿Es un evento serio?» that do NOT mean a serious event. */
const NOT_SERIOUS = new Set(['no', 'desconocido', '']);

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
  if (summary.eventDate) summary.eventDate = summary.eventDate.slice(0, 10);
  return summary;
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
  ['origin', /^(pais|municipio)/],
  ['patient', /^(iniciales|edad|peso|talla|grupo etario|sexo|esta embarazada)/],
  ['event', /^(descripcion del evento|fecha del evento|resultado del evento|es un evento serio)/],
  ['drug', /^(nombre del medicamento|indicacion|dosis|frecuencia|fecha de inicio|fecha de finalizacion|via de administracion|especifique otra via|numero de registro|numero de lote|diluyente|accion tomada)/],
  ['history', /^(antecedentes|medicamentos concomitantes|estudios realizados)/],
  ['reporter', /^(nombre completo del reportante|nombre del reportante|profesion|institucion|telefono|correo|autorizo)/],
];

export function sectionOf(label: string): SectionKey {
  const n = normalizeLabel(label);
  for (const [key, pattern] of SECTION_RULES) if (pattern.test(n)) return key;
  return 'other';
}

/** Groups the answered fields by section, keeping the form order inside each section. */
export function groupBySection(values: FormValue[]): { key: SectionKey; title: string; fields: { label: string; value: string }[] }[] {
  const sorted = [...values].sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
  const groups = new Map<SectionKey, { label: string; value: string }[]>();
  for (const v of sorted) {
    if (v.value === null || v.value === '') continue;
    const key = sectionOf(v.label);
    const list = groups.get(key) ?? [];
    list.push({ label: v.label, value: v.value });
    groups.set(key, list);
  }
  return SECTION_ORDER.filter((k) => groups.has(k)).map((k) => ({ key: k, title: SECTION_TITLES[k], fields: groups.get(k)! }));
}

/**
 * Minimal description stored in requests_general for a pharmacovigilance report.
 * The full answers stay in request_form_value and are only shown inside the module.
 */
export function minimalDescription(summary: Pick<InboxSummary, 'drug' | 'seriousness'>): string {
  const parts = ['Reporte de evento adverso recibido por formulario web.'];
  if (summary.drug) parts.push(`Medicamento: ${summary.drug.slice(0, 200)}.`);
  if (summary.seriousness) parts.push(`¿Evento serio?: ${summary.seriousness.slice(0, 120)}.`);
  parts.push('Los datos completos están en el módulo Solicitudes Farmacovigilancia.');
  return parts.join(' ');
}
