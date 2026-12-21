/**
 * Smart rules of the public pharmacovigilance form (/formulario-externo). Pure: used by the
 * browser to hide questions that do not apply and to shape inputs. Fields are matched by label,
 * the same way the form groups them into steps.
 */

/** Max letters for the patient initials (e.g. «Pedro Alfonso Fernández» → «PAF»). */
export const INITIALS_MAX = 6;

export const INITIALS_LABEL = /\biniciales\b/i;
const PREGNANCY_LABEL = /embaraz/i;
const SEX_LABEL = /^\s*sexo\b/i;
const AGE_GROUP_LABEL = /grupo etario/i;
const START_DATE_LABEL = /fecha de inicio/i;
const END_DATE_LABEL = /fecha de finalizaci[oó]n/i;
/** Dates that are naturally in the future (e.g. a device expiry date). */
const FUTURE_DATE_LABEL = /vencimiento|caducidad/i;

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase();

/** Age groups where a pregnancy question makes no sense. */
const NO_PREGNANCY_AGE_GROUPS = new Set(['recien nacido', 'infante', 'nino']);

/**
 * Should this question be hidden given the answers so far? `answerByLabel` maps a field label to the
 * selected option label (selects) or the typed text.
 */
export function isHiddenByAnswers(label: string, answerByLabel: (pattern: RegExp) => string | null): boolean {
  if (PREGNANCY_LABEL.test(label)) {
    const sex = fold(answerByLabel(SEX_LABEL) ?? '');
    if (sex === 'masculino') return true;
    const ageGroup = fold(answerByLabel(AGE_GROUP_LABEL) ?? '');
    if (NO_PREGNANCY_AGE_GROUPS.has(ageGroup)) return true;
  }
  return false;
}

/** Initials as typed: letters only, upper case, at most INITIALS_MAX. */
export function normalizeInitials(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-ZñÑ]/g, '')
    .toUpperCase()
    .slice(0, INITIALS_MAX);
}

/** Today as YYYY-MM-DD in Colombia time (dates of the report cannot be in the future). */
export function todayIso(now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
}

/** Min/max for a date question: nothing after today; the end of treatment not before its start. */
export function dateBounds(
  label: string,
  answerByLabel: (pattern: RegExp) => string | null,
  now: Date = new Date()
): { min?: string; max?: string } {
  if (FUTURE_DATE_LABEL.test(label)) return {};
  const max = todayIso(now);
  if (END_DATE_LABEL.test(label)) {
    const start = answerByLabel(START_DATE_LABEL);
    if (start && /^\d{4}-\d{2}-\d{2}$/.test(start) && start <= max) return { min: start, max };
  }
  return { max };
}

/** Error for a date outside its bounds, or null. */
export function dateError(value: string, bounds: { min?: string; max?: string }): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  if (bounds.max && value > bounds.max) return 'La fecha no puede ser posterior a hoy.';
  if (bounds.min && value < bounds.min) return 'La fecha no puede ser anterior al inicio del tratamiento.';
  return null;
}
