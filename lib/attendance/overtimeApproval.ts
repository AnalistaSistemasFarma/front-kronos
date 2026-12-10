/**
 * PILOTO ASISTENCIA (reemplazo de CronoSeg) — réplica de `Extra.Aprobar` de CronoSeg (Syklo).
 *
 * Función pura: dado el tipo de aprobación anterior y el nuevo, devuelve las filas de cálculo que CronoSeg inserta en
 * crsCalculo (aquí att.Calculation). CronoSeg nunca borra al revertir: inserta movimientos con signo contrario.
 * Fuente: especificación 06-spec-piloto.md §6.5 (BIZ/Extra.cs:351-500). Se replica tal cual, incluidos dos defectos
 * conocidos (al pasar de Aprobada a otro tipo no se resta HEA; ver nota P7), porque la meta del piloto es ser idéntico.
 *
 * Tipos: 0 No aprobada, 1 Aprobada, 2 Normal, 3 Día normal.
 */

export const APPROVAL_NOT_APPROVED = 0;
export const APPROVAL_APPROVED = 1;
export const APPROVAL_NORMAL = 2;
export const APPROVAL_NORMAL_DAY = 3;

export type ApprovalType = 0 | 1 | 2 | 3;

/** Códigos de concepto que usa la aprobación. */
export type ConceptCode = string;

export interface CalcMovement {
  /** Código del concepto (HEA, HEN, HEP, D o el de la extra: ED, EN, EFD...). */
  conceptCode: ConceptCode;
  /** Minutos con signo. */
  minutes: number;
  /** CronoSeg deja IdExtra en null solo en la fila HEP negativa de la primera aprobación. */
  linkOvertime: boolean;
}

const ORDINARY_OF: Record<string, string> = { ED: 'D', EN: 'N', EFD: 'FD', EFN: 'FN', EDD: 'DD', EDN: 'DN' };

/** ConvertirAOrdinario de CronoSeg: la extra pasa a su equivalente ordinario; sin concepto, D. */
export function toOrdinaryConcept(code: string | null | undefined): string {
  if (!code) return 'D';
  return ORDINARY_OF[code] ?? 'D';
}

export interface ApprovalInput {
  /** Tipo actual en BD; null si la extra nunca se ha decidido. */
  previousType: ApprovalType | null;
  /** true si la extra ya tiene fecha de autorización (CronoSeg usa ambas para decidir "primera aprobación"). */
  previouslyAuthorized: boolean;
  newType: ApprovalType;
  /** Código del concepto de la extra (ED, EN, EFD, EFN, EDD, EDN...). */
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
      // Caso normal: la extra trae concepto. (Sin concepto CronoSeg recalcula con el motor; fuera del piloto.)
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

/** Formato HH:mm de CronoSeg para Tiempo_H (minutos negativos con signo). */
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
