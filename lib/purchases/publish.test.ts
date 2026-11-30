import { describe, expect, it, vi } from 'vitest';
import {
  appendDroppedAttachmentNote,
  buildFirmPayload,
  firmMarker,
  isAttachmentEntryError,
  publishApprovedDraft,
  type PublishSap,
} from './publish';
import { SapError } from '../sap/serviceLayer';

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
    checkAttachment: vi.fn().mockResolvedValue({ status: 'valid' }),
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
});

describe('checkAttachmentEntry', () => {
  it('flags missing files only with a Service Layer error body', async () => {
    vi.resetModules();
    const slError = JSON.stringify({ error: { code: -1, message: { value: 'File not found' } } });
    const getBinary = vi
      .fn()
      .mockRejectedValueOnce(new SapError('GET fallo (400)', 400, slError))
      .mockRejectedValueOnce(new SapError('GET fallo (502)', 502, 'Bad gateway'));
    vi.doMock('../sap/serviceLayer', async (orig) => ({
      ...(await orig<typeof import('../sap/serviceLayer')>()),
      sapGet: vi.fn().mockResolvedValue({ Attachments2_Lines: [{ FileName: 'a', FileExtension: 'pdf' }] }),
      sapGetBinary: getBinary,
    }));
    const mod = await import('./publish');
    const session = {} as never;
    expect((await mod.checkAttachmentEntry(session, 374)).status).toBe('broken');
    expect((await mod.checkAttachmentEntry(session, 374)).status).toBe('unknown');
    vi.doUnmock('../sap/serviceLayer');
  });
});

describe('orphan attachment guard', () => {
  const withAttachment = () => draft({ AttachmentEntry: 374 });

  it('detects SAP attachment entry errors and ignores the upload "already exists" error', () => {
    expect(isAttachmentEntryError("Invalid attachment entry.  [ODRF.AtcEntry] , '374'")).toBe(true);
    expect(isAttachmentEntryError("Entrada de anexo no válida  [OPRQ.AtcEntry] , '374'")).toBe(true);
    expect(isAttachmentEntryError('A file with this name already exists. [Attachments2_Lines.FileName]')).toBe(false);
    expect(isAttachmentEntryError('Other error')).toBe(false);
    expect(isAttachmentEntryError('No se encontró el archivo del anexo')).toBe(true);
  });

  it('keeps the note within the 254-character SAP limit', () => {
    expect(appendDroppedAttachmentNote('x'.repeat(400), 9).length).toBeLessThanOrEqual(254);
    expect(appendDroppedAttachmentNote('', 9)).toContain('#9');
  });

  it('keeps a valid attachment', async () => {
    const sap = fakeSap({ getDraft: vi.fn().mockResolvedValue(withAttachment()) });
    const r = await publishApprovedDraft(sap, 500);
    expect(r).toMatchObject({ ok: true });
    expect(sap.clearDraftAttachment).not.toHaveBeenCalled();
    expect(vi.mocked(sap.createFirm).mock.calls[0][0].AttachmentEntry).toBe(374);
  });

  it('drops a missing attachment before creating the firm document', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const getDraft = vi
      .fn()
      .mockResolvedValueOnce(withAttachment())
      .mockResolvedValueOnce({ ...withAttachment(), AttachmentEntry: null, 'odata.etag': 'W/"new"' });
    const sap = fakeSap({
      getDraft,
      checkAttachment: vi.fn().mockResolvedValue({ status: 'broken', reason: 'attachment_not_found' }),
    });
    const r = await publishApprovedDraft(sap, 500);
    expect(r).toMatchObject({
      ok: true,
      droppedAttachment: { attachmentEntry: 374, reason: 'attachment_not_found', draftCleared: true },
    });
    expect(sap.clearDraftAttachment).toHaveBeenCalledWith(500);
    const payload = vi.mocked(sap.createFirm).mock.calls[0][0];
    expect(payload.AttachmentEntry).toBeNull();
    expect(payload.Comments).toContain('Anexo SAP #374 no disponible');
    // The draft ETag changed after the PATCH: step 2 must use the fresh one.
    expect(sap.markDraftApproved).toHaveBeenCalledWith(500, 900, 'W/"new"');
    warn.mockRestore();
  });

  it('retries once without attachment when SAP rejects the attachment entry', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const createFirm = vi
      .fn()
      .mockRejectedValueOnce(
        new SapError(
          "SAP POST PurchaseRequests fallo (400)",
          400,
          JSON.stringify({ error: { message: { value: "Invalid attachment entry.  [ODRF.AtcEntry] , '374'" } } })
        )
      )
      .mockResolvedValueOnce({ DocEntry: 900, DocNum: 901 });
    const sap = fakeSap({
      getDraft: vi.fn().mockResolvedValue(withAttachment()),
      checkAttachment: vi.fn().mockResolvedValue({ status: 'unknown' }),
      createFirm,
    });
    const r = await publishApprovedDraft(sap, 500);
    expect(createFirm).toHaveBeenCalledTimes(2);
    expect(createFirm.mock.calls[1][0].AttachmentEntry).toBeNull();
    expect(r).toMatchObject({ ok: true, droppedAttachment: { reason: 'sap_rejected_attachment_entry' } });
    warn.mockRestore();
  });

  it('does not retry on unrelated SAP errors', async () => {
    const createFirm = vi.fn().mockRejectedValue(new SapError('SAP POST fallo (400)', 400, 'Other error'));
    const sap = fakeSap({ getDraft: vi.fn().mockResolvedValue(withAttachment()), createFirm });
    await expect(publishApprovedDraft(sap, 500)).rejects.toThrow();
    expect(createFirm).toHaveBeenCalledTimes(1);
    expect(sap.clearDraftAttachment).not.toHaveBeenCalled();
  });
});
