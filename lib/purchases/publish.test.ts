import { describe, expect, it, vi } from 'vitest';
import { buildFirmPayload, firmMarker, publishApprovedDraft, type PublishSap } from './publish';

const draft = (over: Record<string, unknown> = {}) => ({
  DocEntry: 500,
  U_SEND_State: 'LA',
  U_SEND_SolCom: null,
  Comments: 'COMPRA',
  DocDate: '2026-10-15',
  U_SEND_UserId: 32,
  U_SEND_Dep: '12',
  'odata.etag': 'W/"abc"',
  DocumentLines: [{ ItemDescription: 'A', Quantity: 1, RequiredDate: null }],
  ...over,
});

function fakeSap(over: Partial<PublishSap> = {}): PublishSap {
  return {
    getDraft: vi.fn().mockResolvedValue(draft()),
    findFirmByMarker: vi.fn().mockResolvedValue(null),
    createFirm: vi.fn().mockResolvedValue({ DocEntry: 900, DocNum: 901 }),
    markDraftApproved: vi.fn().mockResolvedValue(undefined),
    setFirmSolCom: vi.fn().mockResolvedValue(undefined),
    attachmentExists: vi.fn().mockResolvedValue(true),
    clearDraftAttachment: vi.fn().mockResolvedValue(undefined),
    ...over,
  };
}

describe('buildFirmPayload', () => {
  it('copia el borrador como SAPSEND y lleva la marca de idempotencia', () => {
    const p = buildFirmPayload(draft(), '2026-10-21');
    expect(p).toMatchObject({
      DocDate: '2026-10-21',
      RequriedDate: '2026-10-21',
      DocDueDate: '2026-10-15',
      U_SEND_UserId: 32,
      U_SEND_Dep: '12',
      U_SEND_SolCom: 'D500',
    });
    expect(p.DocumentLines[0].RequiredDate).toBe('2026-10-21');
  });
});

describe('publishApprovedDraft', () => {
  it('crea la firme, aprueba el borrador con If-Match y enlaza la firme', async () => {
    const sap = fakeSap();
    expect(await publishApprovedDraft(sap, 500)).toEqual({ ok: true, firmDocEntry: 900, firmDocNum: 901, resumed: false });
    expect(sap.createFirm).toHaveBeenCalledTimes(1);
    expect(sap.markDraftApproved).toHaveBeenCalledWith(500, 900, 'W/"abc"');
    expect(sap.setFirmSolCom).toHaveBeenCalledWith(900);
  });

  it('reanuda sin duplicar si la firme ya existe con la marca', async () => {
    const sap = fakeSap({ findFirmByMarker: vi.fn().mockResolvedValue({ DocEntry: 900 }) });
    const r = await publishApprovedDraft(sap, 500);
    expect(r).toMatchObject({ ok: true, firmDocEntry: 900, resumed: true });
    expect(sap.findFirmByMarker).toHaveBeenCalledWith(firmMarker(500));
    expect(sap.createFirm).not.toHaveBeenCalled();
  });

  it('si ya esta aprobado con su firme, no vuelve a crear', async () => {
    const sap = fakeSap({ getDraft: vi.fn().mockResolvedValue(draft({ U_SEND_State: 'A', U_SEND_SolCom: '900' })) });
    expect(await publishApprovedDraft(sap, 500)).toMatchObject({ ok: true, firmDocEntry: 900, resumed: true });
    expect(sap.createFirm).not.toHaveBeenCalled();
  });

  it('devuelve conflicto si el borrador ya no esta en LA', async () => {
    const sap = fakeSap({ getDraft: vi.fn().mockResolvedValue(draft({ U_SEND_State: 'NAD' })) });
    expect(await publishApprovedDraft(sap, 500)).toMatchObject({ ok: false, conflict: true, state: 'NAD' });
    expect(sap.createFirm).not.toHaveBeenCalled();
  });

  it('el paso 3 es best-effort', async () => {
    const sap = fakeSap({ setFirmSolCom: vi.fn().mockRejectedValue(new Error('x')) });
    expect(await publishApprovedDraft(sap, 500)).toMatchObject({ ok: true, firmDocEntry: 900 });
  });

  it('quita el anexo que ya no existe en SAP y crea la firme sin anexo', async () => {
    const getDraft = vi
      .fn()
      .mockResolvedValueOnce(draft({ AttachmentEntry: 77 }))
      .mockResolvedValueOnce(draft({ AttachmentEntry: null, 'odata.etag': 'W/"def"' }));
    const sap = fakeSap({ getDraft, attachmentExists: vi.fn().mockResolvedValue(false) });
    const r = await publishApprovedDraft(sap, 500);
    expect(r).toMatchObject({ ok: true, firmDocEntry: 900, attachmentDropped: 77 });
    expect(sap.clearDraftAttachment).toHaveBeenCalledWith(500, 'W/"abc"');
    expect(sap.createFirm).toHaveBeenCalledWith(expect.objectContaining({ AttachmentEntry: null }));
    expect(sap.markDraftApproved).toHaveBeenCalledWith(500, 900, 'W/"def"');
  });

  it('no toca un anexo valido', async () => {
    const sap = fakeSap({ getDraft: vi.fn().mockResolvedValue(draft({ AttachmentEntry: 77 })) });
    const r = await publishApprovedDraft(sap, 500);
    expect(r).not.toHaveProperty('attachmentDropped');
    expect(sap.clearDraftAttachment).not.toHaveBeenCalled();
    expect(sap.createFirm).toHaveBeenCalledWith(expect.objectContaining({ AttachmentEntry: 77 }));
  });

  it('si SAP rechaza la firme por el anexo, lo quita y reintenta una sola vez', async () => {
    const getDraft = vi
      .fn()
      .mockResolvedValueOnce(draft({ AttachmentEntry: 77 }))
      .mockResolvedValueOnce(draft({ AttachmentEntry: null, 'odata.etag': 'W/"def"' }));
    const createFirm = vi
      .fn()
      .mockRejectedValueOnce(new Error('AttachmentEntry error: file not found'))
      .mockResolvedValueOnce({ DocEntry: 900 });
    const sap = fakeSap({ getDraft, createFirm });
    const r = await publishApprovedDraft(sap, 500);
    expect(r).toMatchObject({ ok: true, attachmentDropped: 77 });
    expect(createFirm).toHaveBeenCalledTimes(2);
  });

  it('otros errores de SAP no quitan el anexo', async () => {
    const sap = fakeSap({
      getDraft: vi.fn().mockResolvedValue(draft({ AttachmentEntry: 77 })),
      createFirm: vi.fn().mockRejectedValue(new Error('The selected BP is not a vendor')),
    });
    await expect(publishApprovedDraft(sap, 500)).rejects.toThrow('not a vendor');
    expect(sap.clearDraftAttachment).not.toHaveBeenCalled();
  });
});
