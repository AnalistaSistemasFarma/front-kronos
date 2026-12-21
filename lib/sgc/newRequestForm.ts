import type { SgcFormFieldDefinition } from './flows/definition';

/**
 * New document request form (step 0 of the document flow), client side.
 *
 * Pure helpers shared by the form page and its tests: the client checks mirror the server rules of `createRequest`
 * (lib/sgc/db/requests.ts) so the person sees the problem next to the field before sending. The server keeps the
 * final word: it validates again and its message is shown if it rejects. The payload is exactly the body that
 * POST /api/sgc/requests already accepts (no new field, no new endpoint).
 */

export const SGC_NEW_REQUEST_ENDPOINT = '/api/sgc/requests';

/** Same limits as the server (`text(...)` in createRequest and `validateFieldValue`). */
export const SGC_NEW_REQUEST_LIMITS = {
  subjectMin: 5,
  subjectMax: 300,
  descriptionMin: 10,
  descriptionMax: 4000,
  fieldMax: 4000,
  shortTextMax: 300,
} as const;

export interface SgcNewRequestState {
  requestType: string | null;
  idProcess: string | null;
  idDocumentType: string | null;
  idDocument: string | null;
  idParentDocument: string | null;
  /** 'tipo' (by document type), 'si' or 'no'. */
  requiresTraining: string;
  /** Effective document name (typed, or the suggested one for a new version). */
  subject: string;
  description: string;
  values: Record<string, string>;
}

export interface SgcNewRequestRules {
  /** The selected document type may point to a parent document (new document, not a parent type). */
  canHaveParent: boolean;
  /** The selected document type inherits the parent number (coding guide): the parent is mandatory. */
  parentRequired: boolean;
  /** Request-level fields of the current flow version. */
  fields: Pick<SgcFormFieldDefinition, 'key' | 'label' | 'required' | 'type' | 'options'>[];
}

/** Error per field. Keys: requestType, idProcess, idDocumentType, idParentDocument, idDocument, subject, description, field:<key>. */
export type SgcNewRequestErrors = Record<string, string>;

export const fieldErrorKey = (key: string) => `field:${key}`;

const blank = (v: string | null | undefined) => v === null || v === undefined || v.trim() === '';

function checkFlowField(field: SgcNewRequestRules['fields'][number], raw: string | undefined): string | null {
  if (blank(raw)) return field.required ? `«${field.label}» es obligatorio.` : null;
  const value = String(raw).trim();
  if (value.length > SGC_NEW_REQUEST_LIMITS.fieldMax) return `«${field.label}» admite máximo ${SGC_NEW_REQUEST_LIMITS.fieldMax} caracteres.`;
  switch (field.type) {
    case 'numero':
      return Number.isFinite(Number(value)) ? null : `«${field.label}» debe ser un número.`;
    case 'fecha':
      return /^\d{4}-\d{2}-\d{2}$/.test(value) ? null : `«${field.label}» debe ser una fecha válida.`;
    case 'seleccion':
      return field.options.includes(value) ? null : `«${field.label}»: elija una de las opciones.`;
    case 'si_no':
      return value === 'si' || value === 'no' ? null : `«${field.label}» debe ser sí o no.`;
    case 'texto':
      return value.length > SGC_NEW_REQUEST_LIMITS.shortTextMax ? `«${field.label}» admite máximo ${SGC_NEW_REQUEST_LIMITS.shortTextMax} caracteres.` : null;
    default:
      return null;
  }
}

/** Client checks before sending (an empty object means the form can be sent). */
export function validateNewRequest(state: SgcNewRequestState, rules: SgcNewRequestRules): SgcNewRequestErrors {
  const errors: SgcNewRequestErrors = {};
  const L = SGC_NEW_REQUEST_LIMITS;
  if (blank(state.requestType)) errors.requestType = 'Elija el tipo de solicitud.';
  if (state.requestType === 'nuevo') {
    if (blank(state.idProcess)) errors.idProcess = 'Elija el proceso al que pertenece el documento.';
    if (blank(state.idDocumentType)) errors.idDocumentType = 'Elija el tipo documental.';
    if (rules.canHaveParent && rules.parentRequired && blank(state.idParentDocument)) {
      errors.idParentDocument = 'Este tipo documental hereda el número de su documento padre: elija el documento padre.';
    }
  } else if (!blank(state.requestType)) {
    if (blank(state.idDocument)) errors.idDocument = 'Elija el documento vigente sobre el que se hace la solicitud.';
  }
  const subject = state.subject.trim();
  if (subject.length < L.subjectMin) errors.subject = `Escriba el nombre del documento (mínimo ${L.subjectMin} caracteres).`;
  else if (subject.length > L.subjectMax) errors.subject = `El nombre del documento admite máximo ${L.subjectMax} caracteres.`;
  const description = state.description.trim();
  if (description.length < L.descriptionMin) errors.description = `Explique la justificación (mínimo ${L.descriptionMin} caracteres).`;
  else if (description.length > L.descriptionMax) errors.description = `La justificación admite máximo ${L.descriptionMax} caracteres.`;
  for (const f of rules.fields) {
    const message = checkFlowField(f, state.values[f.key]);
    if (message) errors[fieldErrorKey(f.key)] = message;
  }
  return errors;
}

/** Body of POST /api/sgc/requests, exactly as the form has always sent it. */
export function buildNewRequestPayload(idCompany: number, state: SgcNewRequestState, rules: Pick<SgcNewRequestRules, 'canHaveParent'>) {
  const isNew = state.requestType === 'nuevo';
  return {
    company: idCompany,
    requestType: state.requestType,
    subject: state.subject,
    description: state.description,
    idProcess: isNew ? Number(state.idProcess) : undefined,
    idDocumentType: isNew ? Number(state.idDocumentType) : undefined,
    idDocument: !isNew ? Number(state.idDocument) : undefined,
    idParentDocument: rules.canHaveParent && state.idParentDocument ? Number(state.idParentDocument) : undefined,
    requiresTraining: state.requiresTraining === 'tipo' ? undefined : state.requiresTraining,
    formValues: state.values,
  };
}

export type SgcSend = <T>(url: string, method: 'POST', body: unknown) => Promise<T>;

/** Sends the request through the existing API and returns the new request id. */
export async function submitNewRequest(send: SgcSend, idCompany: number, state: SgcNewRequestState, rules: Pick<SgcNewRequestRules, 'canHaveParent'>): Promise<{ idRequest: number }> {
  return send<{ idRequest: number }>(SGC_NEW_REQUEST_ENDPOINT, 'POST', buildNewRequestPayload(idCompany, state, rules));
}
