import { ASKS_CELEBRATION } from '../ui/celebration';
import { isFirmaAuthorizationItem, isOrionReviewResolution } from '../orion/signerAuthMarkers';

/** Decision on an authorization: one call for «Autorizaciones» and for the detail of a request on phones (2026-12-28). */
export const AUTHORIZED = 2;
export const REJECTED = 3;
export type DecisionStatus = typeof AUTHORIZED | typeof REJECTED;

export const QUICK_REJECT_REASONS = ['Falta soporte documental', 'Información incompleta', 'Valores o datos por corregir', 'No corresponde al presupuesto'];

/** The person that counts is the one of the session: the server checks it again and refuses the rest. */
export async function saveAuthorizationDecision(decision: {
  taskId: number;
  status: DecisionStatus;
  userId: string | null;
  /** Reason of a rejection. */
  resolution: string | null;
}): Promise<{ ok: boolean; error?: string; /** No answer came: the decision may be saved. */ lost?: boolean; /** The server said yes: never for the SGC, nor when it is not known. */ celebrate?: boolean }> {
  try {
    const response = await fetch('/api/requests-general/update-activities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...ASKS_CELEBRATION },
      body: JSON.stringify({ id: decision.taskId, id_status: decision.status, id_assigned: decision.userId, resolution: decision.resolution }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: typeof data.error === 'string' ? data.error : `Error ${response.status}` };
    return { ok: true, celebrate: data.celebrate === true };
  } catch (e) {
    console.error('Error updating activity', decision.taskId, e);
    return { ok: false, error: 'Error de red al autorizar', lost: true };
  }
}

/** Signatures and document validations are decided on their document, never with the plain call. */
export function isPlainAuthorization(row: { resolution?: string | null; type_authorization?: string | null; task?: string | null }): boolean {
  return !isOrionReviewResolution(row.resolution) && !isFirmaAuthorizationItem({ resolution: row.resolution, typeAuthorization: row.type_authorization, taskName: row.task });
}
