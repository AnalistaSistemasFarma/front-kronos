/**
 * ATTENDANCE PILOT (CronoSeg replacement) - replica of CronoSeg (Syklo) `Extra.Aprobar`.
 *
 * Pure function: given the previous and the new approval type, returns the calculation rows that CronoSeg inserts into
 * crsCalculo (here att.Calculation). CronoSeg never deletes on reversal: it inserts opposite-sign movements.
 * Source: pilot spec 06-spec-piloto.md section 6.5 (BIZ/Extra.cs:351-500). Replicated as is, including two known
 * defects (moving from Approved to another type does not subtract HEA; note P7), because the pilot must be identical.
 *
 * Types: 0 not approved, 1 approved, 2 normal, 3 normal day.
 */

export const APPROVAL_NOT_APPROVED = 0;
export const APPROVAL_APPROVED = 1;
export const APPROVAL_NORMAL = 2;
export const APPROVAL_NORMAL_DAY = 3;

export type ApprovalType = 0 | 1 | 2 | 3;

/** Concept codes used by the approval. */
export type ConceptCode = string;

export interface CalcMovement {
  /** Concept code (HEA, HEN, HEP, D or the overtime concept: ED, EN, EFD...). */
  conceptCode: ConceptCode;
  /** Signed minutes. */
  minutes: number;
  /** CronoSeg leaves IdExtra null only on the negative HEP row of the first approval. */
  linkOvertime: boolean;
}

const ORDINARY_OF: Record<string, string> = { ED: 'D', EN: 'N', EFD: 'FD', EFN: 'FN', EDD: 'DD', EDN: 'DN' };

/** CronoSeg ConvertirAOrdinario: overtime maps to its ordinary equivalent; without concept, D. */
export function toOrdinaryConcept(code: string | null | undefined): string {
  if (!code) return 'D';
  return ORDINARY_OF[code] ?? 'D';
}

export interface ApprovalInput {
  /** Current type in the DB; null when the overtime was never decided. */
  previousType: ApprovalType | null;
  /** true when the overtime already has an authorization date (CronoSeg uses both to detect a first approval). */
  previouslyAuthorized: boolean;
  newType: ApprovalType;
  /** Overtime concept code (ED, EN, EFD, EFN, EDD, EDN...). */
  overtimeConcept: string | null;
  minutes: number;
}

export function buildApprovalMovements(input: ApprovalInput): CalcMovement[] {
  const { previousType, previouslyAuthorized, newType, overtimeConcept, minutes } = input;
  const m = Math.trunc(minutes);
  const concept = overtimeConcept || null;
  const out: CalcMovement[] = [];
  const add = (conceptCode: string, sign: 1 | -1, linkOvertime = true) =>
    out.push({ conceptCode, minutes: sign * m, linkOvertime });

  const firstApproval = previousType === null || !previouslyAuthorized;
  if (firstApproval) {
    if (newType === APPROVAL_APPROVED) {
      // Usual case: the overtime has a concept. (Without one CronoSeg reruns the engine; out of pilot scope.)
      add(concept ?? 'D', 1);
      add('HEA', 1);
    } else if (newType === APPROVAL_NORMAL) {
      add('D', 1);
    } else if (newType === APPROVAL_NORMAL_DAY) {
      add(toOrdinaryConcept(concept), 1);
    } else {
      add('HEN', 1);
    }
    add('HEP', -1, false);
    return out;
  }

  if (previousType === newType) return out;

  const c = concept ?? 'D';
  switch (previousType) {
    case APPROVAL_NOT_APPROVED:
      if (newType === APPROVAL_NORMAL) add('D', 1);
      else {
        add(c, 1);
        add('HEA', 1);
      }
      add('HEN', -1);
      break;
    case APPROVAL_APPROVED:
      if (newType === APPROVAL_NORMAL) add('D', 1);
      else add('HEN', 1);
      add(c, -1);
      if (newType === APPROVAL_NOT_APPROVED) add('HEA', 1);
      break;
    case APPROVAL_NORMAL:
    case APPROVAL_NORMAL_DAY:
      if (newType === APPROVAL_APPROVED) add(c, 1);
      else add('HEN', 1);
      add(c, -1);
      if (newType === APPROVAL_NOT_APPROVED) add('HEA', 1);
      break;
    default:
      add(newType === APPROVAL_APPROVED ? c : 'D', 1);
      add('HEA', 1);
      add('HEN', -1);
  }
  return out;
}

/** CronoSeg HH:mm format for Tiempo_H (negative minutes keep the sign). */
export function minutesToHoursText(minutes: number): string {
  const sign = minutes < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(minutes));
  const h = Math.floor(abs / 60);
  const mm = abs % 60;
  return `${sign}${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function isApprovalType(v: unknown): v is ApprovalType {
  return v === 0 || v === 1 || v === 2 || v === 3;
}
