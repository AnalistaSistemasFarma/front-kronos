import { describe, expect, it, vi } from 'vitest';
import { canCreateDocumentRequest } from '../permissions';
import {
  SGC_NEW_REQUEST_ENDPOINT,
  buildNewRequestPayload,
  fieldErrorKey,
  submitNewRequest,
  validateNewRequest,
  type SgcNewRequestRules,
  type SgcNewRequestState,
} from '../newRequestForm';

/**
 * SGC-REQ-187: «Nuevo documento» on the SGC entry page and the new document request form on the Panel kit.
 * The client checks mirror the server rules of createRequest; the payload is the body the API already accepts.
 */

const base: SgcNewRequestState = {
  requestType: 'nuevo',
  idProcess: '4',
  idDocumentType: '7',
  idDocument: null,
  idParentDocument: null,
  requiresTraining: 'tipo',
  subject: 'Procedimiento de compras',
  description: 'Se necesita para el nuevo proceso de compras.',
  values: {},
};
const rules: SgcNewRequestRules = { canHaveParent: false, parentRequired: false, fields: [] };

describe('[SGC-REQ-187] who may create a document request', () => {
  it('document management or Quality may create; reading or flow admin alone may not', () => {
    expect(canCreateDocumentRequest({ canManage: true, canQuality: false })).toBe(true);
    expect(canCreateDocumentRequest({ canManage: false, canQuality: true })).toBe(true);
    expect(canCreateDocumentRequest({ canManage: false, canQuality: false })).toBe(false);
    expect(canCreateDocumentRequest(null)).toBe(false);
    expect(canCreateDocumentRequest(undefined)).toBe(false);
  });
});

describe('[SGC-REQ-187] new document request form · client checks', () => {
  it('a complete new document request has no errors', () => {
    expect(validateNewRequest(base, rules)).toEqual({});
  });

  it('asks for the request type', () => {
    expect(validateNewRequest({ ...base, requestType: null }, rules).requestType).toBe('Elija el tipo de solicitud.');
  });

  it('a new document needs process and document type', () => {
    const e = validateNewRequest({ ...base, idProcess: null, idDocumentType: ' ' }, rules);
    expect(e.idProcess).toMatch(/proceso/);
    expect(e.idDocumentType).toMatch(/tipo documental/);
  });

  it('the parent is mandatory only when the type inherits the parent number', () => {
    expect(validateNewRequest(base, { ...rules, canHaveParent: true, parentRequired: true }).idParentDocument).toMatch(/documento padre/);
    expect(validateNewRequest(base, { ...rules, canHaveParent: true, parentRequired: false }).idParentDocument).toBeUndefined();
    expect(validateNewRequest({ ...base, idParentDocument: '9' }, { ...rules, canHaveParent: true, parentRequired: true }).idParentDocument).toBeUndefined();
  });

  it('a new version or modification needs the current document (not process or type)', () => {
    const e = validateNewRequest({ ...base, requestType: 'nueva_version', idProcess: null, idDocumentType: null }, rules);
    expect(e.idDocument).toMatch(/documento vigente/);
    expect(e.idProcess).toBeUndefined();
    expect(validateNewRequest({ ...base, requestType: 'modificacion', idDocument: '12' }, rules)).toEqual({});
  });

  it('document name: 5 to 300 characters (same as the server)', () => {
    expect(validateNewRequest({ ...base, subject: '  abc ' }, rules).subject).toMatch(/mínimo 5/);
    expect(validateNewRequest({ ...base, subject: 'x'.repeat(301) }, rules).subject).toMatch(/máximo 300/);
    expect(validateNewRequest({ ...base, subject: 'x'.repeat(300) }, rules).subject).toBeUndefined();
  });

  it('justification: 10 to 4000 characters (same as the server)', () => {
    expect(validateNewRequest({ ...base, description: 'corta' }, rules).description).toMatch(/mínimo 10/);
    expect(validateNewRequest({ ...base, description: 'x'.repeat(4001) }, rules).description).toMatch(/máximo 4000/);
  });

  it('flow fields: required, number, date, option, yes/no, short text and length', () => {
    const fields: SgcNewRequestRules['fields'] = [
      { key: 'urgencia', label: 'Urgencia', required: true, type: 'seleccion', options: ['Normal', 'Alta'] },
      { key: 'cantidad', label: 'Cantidad', required: false, type: 'numero', options: [] },
      { key: 'fecha', label: 'Fecha', required: false, type: 'fecha', options: [] },
      { key: 'aplica', label: 'Aplica', required: false, type: 'si_no', options: [] },
      { key: 'nota', label: 'Nota', required: false, type: 'texto', options: [] },
      { key: 'detalle', label: 'Detalle', required: false, type: 'texto_largo', options: [] },
    ];
    const r = { ...rules, fields };
    const empty = validateNewRequest(base, r);
    expect(empty[fieldErrorKey('urgencia')]).toBe('«Urgencia» es obligatorio.');
    expect(Object.keys(empty)).toEqual([fieldErrorKey('urgencia')]);
    const bad = validateNewRequest(
      { ...base, values: { urgencia: 'Otra', cantidad: 'diez', fecha: '18/12/2026', aplica: 'quizas', nota: 'x'.repeat(301), detalle: 'y'.repeat(4001) } },
      r
    );
    expect(bad[fieldErrorKey('urgencia')]).toMatch(/opciones/);
    expect(bad[fieldErrorKey('cantidad')]).toMatch(/número/);
    expect(bad[fieldErrorKey('fecha')]).toMatch(/fecha/);
    expect(bad[fieldErrorKey('aplica')]).toMatch(/sí o no/);
    expect(bad[fieldErrorKey('nota')]).toMatch(/máximo 300/);
    expect(bad[fieldErrorKey('detalle')]).toMatch(/máximo 4000/);
    const good = validateNewRequest(
      { ...base, values: { urgencia: 'Alta', cantidad: '3', fecha: '2026-12-18', aplica: 'si', nota: 'ok', detalle: 'texto largo' } },
      r
    );
    expect(good).toEqual({});
  });
});

describe('[SGC-REQ-187] new document request form · payload and send', () => {
  it('a new document sends process, type, optional parent and training choice', () => {
    expect(buildNewRequestPayload(3, { ...base, idParentDocument: '9', requiresTraining: 'si', values: { urgencia: 'Normal' } }, { canHaveParent: true })).toEqual({
      company: 3,
      requestType: 'nuevo',
      subject: 'Procedimiento de compras',
      description: 'Se necesita para el nuevo proceso de compras.',
      idProcess: 4,
      idDocumentType: 7,
      idDocument: undefined,
      idParentDocument: 9,
      requiresTraining: 'si',
      formValues: { urgencia: 'Normal' },
    });
  });

  it('a new version sends the current document only; «según el tipo» sends no training choice', () => {
    const p = buildNewRequestPayload(3, { ...base, requestType: 'nueva_version', idDocument: '12', idParentDocument: '9' }, { canHaveParent: false });
    expect(p).toMatchObject({ requestType: 'nueva_version', idDocument: 12, idProcess: undefined, idDocumentType: undefined, idParentDocument: undefined, requiresTraining: undefined });
  });

  it('sends through the existing API (POST /api/sgc/requests) and returns the new id', async () => {
    const send = vi.fn().mockResolvedValue({ idRequest: 951 });
    await expect(submitNewRequest(send, 3, base, { canHaveParent: false })).resolves.toEqual({ idRequest: 951 });
    expect(SGC_NEW_REQUEST_ENDPOINT).toBe('/api/sgc/requests');
    expect(send).toHaveBeenCalledWith('/api/sgc/requests', 'POST', buildNewRequestPayload(3, base, { canHaveParent: false }));
  });
});
