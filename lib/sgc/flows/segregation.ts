/**
 * SEGREGACIÓN DE FUNCIONES del flujo documental — funciones PURAS.
 *
 * Regla base (2026-10-05): quien hace la solicitud no la elabora ni la firma;
 * quien elabora no revisa ni aprueba su propio documento.
 *
 * EXCEPCIÓN PARA CALIDAD (RN de Nicolás, 2026-10-13, solicitud #1 de OLP):
 * a las personas con el permiso de Aseguramiento de Calidad del SGC de la
 * empresa se les permite:
 *   1. ELABORAR aunque ellas mismas hayan hecho la solicitud;
 *   2. ser REVISORAS aunque hayan hecho la solicitud;
 *   3. (WITHDRAWN 2026-12-15, COD-14 / URS-FLU-01) reviewing the document
 *      they elaborated is no longer allowed, even with the company setting on.
 * La APROBACIÓN no cambia: solo cargos autorizados, nunca quien elaboró ni
 * quien hizo la solicitud. Para quien no es de Calidad no cambia nada.
 *
 * DISTINCT SIGNERS PER STEP (2026-12-15, COD-14 / URS-FLU-01, no exceptions):
 * whoever elaborated a version cannot review or approve it, and whoever
 * reviewed it cannot approve it (nor the other way around), including
 * substitutes.
 */

export interface SgcSegregationContext {
  requesterEmail: string;
  elaboratorEmail: string;
  /** Personas con el permiso de Aseguramiento de Calidad del SGC en la empresa (en minúscula). */
  quality: ReadonlySet<string>;
  /** Ajuste de la empresa (punto 3): Calidad puede revisar lo que elaboró. */
  qualitySelfReview: boolean;
}

/** Tipo de paso de firmantes según su significado de firma. */
export type SgcSignerStepKind = 'revision' | 'aprobacion' | 'otro';

export function signerStepKind(step: { assignment?: string | null; signatureMeaning?: string | null } | null | undefined): SgcSignerStepKind {
  if (!step || step.assignment !== 'firmantes') return 'otro';
  if (step.signatureMeaning === 'reviso') return 'revision';
  if (step.signatureMeaning === 'aprobo') return 'aprobacion';
  return 'otro';
}

const low = (e: string | null | undefined) => (e ?? '').trim().toLowerCase();

/** Contexto ESTRICTO (sin excepción): el comportamiento del 2026-10-05. */
export function strictSegregation(requesterEmail: string, elaboratorEmail: string): SgcSegregationContext {
  return { requesterEmail, elaboratorEmail, quality: new Set(), qualitySelfReview: false };
}

/** (1) ¿Puede quedar como elaborador quien hizo la solicitud? Solo si es de Calidad. */
export function requesterMayElaborate(email: string, requesterEmail: string, quality: ReadonlySet<string>): boolean {
  const e = low(email);
  return e !== low(requesterEmail) || quality.has(e);
}

/**
 * Motivo por el que la persona NO puede ser firmante del paso por segregación
 * (solicitante o elaborador de la solicitud), o null si puede.
 */
export function signerSegregationDenial(email: string, kind: SgcSignerStepKind, stepName: string, ctx: SgcSegregationContext): string | null {
  const e = low(email);
  const isQuality = ctx.quality.has(e);
  // COD-14: the elaborator never signs review or approval of the same version (no exceptions).
  if (e === low(ctx.elaboratorEmail)) return `El elaborador no puede ser firmante de ${stepName} de su propio documento.`;
  if (e === low(ctx.requesterEmail)) {
    // (2) Solo en revisión y solo Calidad.
    if (!(kind === 'revision' && isQuality)) return `Quien hizo la solicitud no puede ser firmante de ${stepName} de su propia solicitud.`;
  }
  return null;
}

/** (3) Withdrawn (COD-14): the elaborator never decides a review or approval step of the same version. */
export function elaboratorMayReview(_kind: SgcSignerStepKind, _ctx: SgcSegregationContext): boolean {
  return false;
}

/** Another signature step (elaboró, revisó or aprobó) of the same version and its people (assigned or who already signed). */
export interface SgcOtherStepSigners {
  stepName: string;
  emails: readonly string[];
}

/**
 * COD-14 / URS-FLU-01: a person signs at most one review/approval step of the
 * same version (the reviewer never approves it). `others` excludes the step itself. Returns the reason (Spanish, user-facing) or null.
 */
export function crossStepSignerDenial(email: string, kind: SgcSignerStepKind, stepName: string, others: readonly SgcOtherStepSigners[]): string | null {
  if (kind === 'otro') return null;
  const e = low(email);
  for (const o of others) {
    if (o.emails.some((x) => low(x) === e)) {
      return `${e} ya es firmante de ${o.stepName} de esta versión: cada paso de firma (elaboró, revisó, aprobó) lo debe hacer una persona distinta.`;
    }
  }
  return null;
}

/** Personas (solicitante y/o elaborador) que la excepción deja ser REVISORAS en esta solicitud. */
export function reviewExemptions(ctx: SgcSegregationContext): string[] {
  const out = new Set<string>();
  for (const e of [low(ctx.requesterEmail), low(ctx.elaboratorEmail)]) {
    if (e && signerSegregationDenial(e, 'revision', 'la revisión', ctx) === null) out.add(e);
  }
  return [...out];
}
