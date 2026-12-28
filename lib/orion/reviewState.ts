import type {
  OrionReviewApproval,
  OrionReviewState,
  OrionSignatureState,
} from './types';

export type OrionReviewValidator = {
  userId: string;
  email: string;
  name?: string | null;
  jobTitle?: string | null;
  order: number;
};

export function orionReviewStatus(state?: OrionSignatureState | null): OrionReviewState['status'] {
  return state?.review?.status ?? 'SIN_VALIDACION';
}

/**
 * Lo que se sabe solo con el documento: una validación iniciada decide por sí sola.
 * `null` = depende de si el flujo tiene validadores (hay que consultarlo).
 */
export function knownReadyForSigning(state?: OrionSignatureState | null): boolean | null {
  if (state?.skipValidation) return true;
  const status = state?.review?.status;
  if (!status || status === 'SIN_VALIDACION') return null;
  return status === 'APROBADO';
}

/**
 * Sin validadores en el flujo, o documento marcado "Sin validación" → se puede firmar como siempre.
 * Con validadores → solo tras la aprobación del último validador elegido para el documento.
 */
export function isOrionReadyForSigning(
  state: OrionSignatureState | null | undefined,
  flowHasValidators: boolean
): boolean {
  if (!flowHasValidators || state?.skipValidation) return true;
  return orionReviewStatus(state) === 'APROBADO';
}

export function buildPendingApprovals(validators: OrionReviewValidator[]): OrionReviewApproval[] {
  return [...validators]
    .sort((a, b) => a.order - b.order)
    .map((v, index) => ({
      userId: v.userId,
      email: v.email.trim().toLowerCase(),
      name: v.name ?? null,
      jobTitle: v.jobTitle ?? null,
      order: index + 1,
      decision: 'PENDIENTE' as const,
      decidedAt: null,
      comment: null,
    }));
}

/**
 * Validadores de UN documento: el preparador elige quiénes (del grupo del flujo) y en qué
 * orden. Devuelve también los ids que no pertenecen al grupo para rechazarlos.
 */
export function orderDocumentValidators(
  flowValidators: OrionReviewValidator[],
  selectedUserIds: unknown
): { validators: OrionReviewValidator[]; unknownIds: string[] } {
  const byId = new Map(flowValidators.map((v) => [v.userId, v]));
  const validators: OrionReviewValidator[] = [];
  const unknownIds: string[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(selectedUserIds) ? selectedUserIds : []) {
    const id = String(raw ?? '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const validator = byId.get(id);
    if (!validator) {
      unknownIds.push(id);
      continue;
    }
    validators.push({ ...validator, order: validators.length + 1 });
  }
  return { validators, unknownIds };
}

/** Orden usado en la ronda anterior del documento (para reenviar una versión corregida). */
export function previousReviewValidatorIds(review?: OrionReviewState | null): string[] {
  return [...(review?.approvals ?? [])]
    .sort((a, b) => a.order - b.order)
    .map((a) => String(a.userId ?? '').trim())
    .filter(Boolean);
}

export function currentPendingApproval(
  review?: OrionReviewState | null
): OrionReviewApproval | null {
  if (!review || review.status !== 'EN_VALIDACION') return null;
  return (
    [...review.approvals]
      .sort((a, b) => a.order - b.order)
      .find((a) => a.decision === 'PENDIENTE') ?? null
  );
}

export const SELF_REVIEW_COMMENT = 'Validó al preparar el documento';

function isSameUser(
  approval: OrionReviewApproval,
  user: { userId?: string | null; email?: string | null }
): boolean {
  const id = String(user.userId ?? '').trim();
  if (id && String(approval.userId ?? '').trim() === id) return true;
  const email = String(user.email ?? '').trim().toLowerCase();
  return Boolean(email) && approval.email.trim().toLowerCase() === email;
}

/** ¿Quien envía a validación es también uno de los validadores elegidos? */
export function submitterIsValidator(
  approvals: OrionReviewApproval[],
  submitter: { userId?: string | null; email?: string | null }
): boolean {
  return approvals.some((a) => isSameUser(a, submitter));
}

/**
 * La preparadora que también valida no se crea una tarea a sí misma: su paso queda aprobado
 * al enviar (ella preparó y validó). Si era la única que faltaba, el documento queda aprobado
 * para firma y en la firma ubica su visto bueno como cualquier validador.
 */
export function autoApproveSubmitter(
  review: OrionReviewState,
  submitter: { userId?: string | null; email?: string | null; name?: string | null },
  at: string
): OrionReviewState {
  if (review.status !== 'EN_VALIDACION') return review;
  let changed = false;
  const approvals = review.approvals.map((a) => {
    // Whoever asked for the correction always reviews the corrected version (never auto-approved).
    if (a.decision !== 'PENDIENTE' || a.correctedIn || !isSameUser(a, submitter)) return a;
    changed = true;
    return {
      ...a,
      decision: 'APROBADO' as const,
      decidedAt: at,
      comment: SELF_REVIEW_COMMENT,
      name: a.name || submitter.name || null,
    };
  });
  if (!changed) return review;
  const stillPending = approvals.some((a) => a.decision === 'PENDIENTE');
  return stillPending
    ? { ...review, approvals }
    : { ...review, approvals, status: 'APROBADO', approvedAt: at };
}

/**
 * Corrected version after a return (2026-12-16, Juan Fonseca): validators who already approved
 * keep their approval and do not review again; whoever asked for the correction reviews the new
 * version (marked with `correctedIn`), and anyone who had not decided yet still has to. The order
 * of the chosen validators stays, so the next turn is the first one still pending.
 */
export function approvalsForCorrectedVersion(
  previous: OrionReviewState,
  validators: OrionReviewValidator[],
  versionLabel: string
): OrionReviewApproval[] {
  return buildPendingApprovals(validators).map((a) => {
    const user = { userId: a.userId, email: a.email };
    const approved = previous.approvals.find((p) => p.decision === 'APROBADO' && isSameUser(p, user));
    if (approved) {
      return {
        ...a,
        decision: 'APROBADO' as const,
        decidedAt: approved.decidedAt ?? null,
        comment: approved.comment ?? null,
        name: a.name || approved.name || null,
      };
    }
    const returned = previous.approvals.some((p) => p.decision === 'DEVUELTO' && isSameUser(p, user));
    return returned ? { ...a, correctedIn: versionLabel } : a;
  });
}

function validatorKey(a: { userId?: string | null; email: string }): string {
  return String(a.userId ?? '').trim() || a.email.trim().toLowerCase();
}

/**
 * People who can be on the list when it is edited: the flow validators plus the ones the document
 * already has. Someone no longer enabled in the flow is not dropped just because the list was saved.
 */
export function editableValidatorPool(
  flowValidators: OrionReviewValidator[],
  review?: OrionReviewState | null
): OrionReviewValidator[] {
  const known = new Set(flowValidators.map((v) => v.userId));
  const extra = (review?.approvals ?? []).flatMap((a) => {
    const userId = String(a.userId ?? '').trim();
    if (!userId || known.has(userId)) return [];
    return [{ userId, email: a.email, name: a.name ?? null, jobTitle: a.jobTitle ?? null, order: a.order }];
  });
  return [...flowValidators, ...extra];
}

/** New list of validators: whoever stays keeps the decision, whoever enters is pending. */
export function replaceReviewApprovals(
  current: OrionReviewApproval[],
  validators: OrionReviewValidator[]
): { approvals: OrionReviewApproval[]; added: OrionReviewApproval[]; removed: OrionReviewApproval[] } {
  const previous = new Map(current.map((a) => [validatorKey(a), a]));
  const added: OrionReviewApproval[] = [];
  const approvals = validators.map((v, index) => {
    const order = index + 1;
    const kept = previous.get(validatorKey(v));
    if (kept) return { ...kept, order };
    const fresh = { ...buildPendingApprovals([v])[0], order };
    added.push(fresh);
    return fresh;
  });
  const keptKeys = new Set(approvals.map(validatorKey));
  return { approvals, added, removed: current.filter((a) => !keptKeys.has(validatorKey(a))) };
}

/**
 * Edits the validators of a PDF that is in validation, returned or already approved (2026-12-28,
 * Juan Fonseca). Adding someone to an approved PDF reopens the validation only for that person.
 * A returned PDF stays returned: the corrected version is still required.
 */
export function editReviewValidators(
  review: OrionReviewState,
  validators: OrionReviewValidator[],
  at: string
): { review: OrionReviewState; added: OrionReviewApproval[]; removed: OrionReviewApproval[] } {
  const { approvals, added, removed } = replaceReviewApprovals(review.approvals, validators);
  // With a new validator the PDF has its own validation: it no longer just inherits the one of the
  // Word, so a correction asked by that person cannot be approved by uploading another version.
  const base = added.length > 0 ? { ...review, source: null, sourceVersionLabel: null } : review;
  if (review.status === 'DEVUELTO_CORRECCION') return { review: { ...base, approvals }, added, removed };
  const allApproved = approvals.every((a) => a.decision === 'APROBADO');
  return {
    review: {
      ...base,
      approvals,
      status: allApproved ? 'APROBADO' : 'EN_VALIDACION',
      approvedAt: allApproved ? review.approvedAt ?? at : null,
    },
    added,
    removed,
  };
}

export function completedApprovals(review?: OrionReviewState | null): OrionReviewApproval[] {
  return (review?.approvals ?? [])
    .filter((a) => a.decision === 'APROBADO')
    .sort((a, b) => a.order - b.order);
}

export function markReviewReturned(
  review: OrionReviewState,
  opts: { reason: string | null; returnedBy: string | null }
): OrionReviewState {
  return {
    ...review,
    status: 'DEVUELTO_CORRECCION',
    returnReason: opts.reason,
    returnedBy: opts.returnedBy,
    returnedAt: new Date().toISOString(),
  };
}

/**
 * PDF que viene de un Word validado: una subversión corregida del PDF conserva la aprobación del
 * Word (una sola validación) y queda lista para firmar otra vez.
 */
export function keepWordApprovalForNewVersion(review: OrionReviewState, versionLabel: string): OrionReviewState {
  return {
    ...review,
    status: 'APROBADO',
    versionLabel,
    returnReason: null,
    returnedBy: null,
    returnedAt: null,
  };
}

/** Tras reemplazar el PDF (nueva subversión) las aprobaciones anteriores dejan de valer. */
export function resetReviewForNewVersion(
  review: OrionReviewState | null | undefined,
  versionLabel: string
): OrionReviewState | null {
  if (!review) return null;
  // Validado en el Word: el PDF no se vuelve a validar.
  if (review.source === 'word') return keepWordApprovalForNewVersion(review, versionLabel);
  return {
    ...review,
    status: review.status === 'DEVUELTO_CORRECCION' ? 'DEVUELTO_CORRECCION' : 'SIN_VALIDACION',
    versionLabel,
    approvedAt: null,
    approvals: review.approvals.map((a) => ({
      ...a,
      decision: 'PENDIENTE',
      decidedAt: null,
      comment: null,
    })),
  };
}

export const ORION_REVIEW_STATUS_LABEL: Record<OrionReviewState['status'], string> = {
  SIN_VALIDACION: 'Sin enviar a validación',
  EN_VALIDACION: 'En validación',
  DEVUELTO_CORRECCION: 'Devuelto para corrección',
  APROBADO: 'Aprobado para firma',
};
