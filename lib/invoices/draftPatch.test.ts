import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const sapPatch = vi.hoisted(() => vi.fn());
vi.mock('../sap/serviceLayer', async (original) => ({
  ...(await original<typeof import('../sap/serviceLayer')>()),
  sapPatch,
}));

import { SapError, type SapSession } from '../sap/serviceLayer';
import { patchInvoiceDraft } from './draftPatch';

const sap = { companyDB: 'TEST' } as SapSession;
const draft = { AttachmentEntry: 374, 'odata.etag': 'W/"1"' };
const refusal = (message: string, status = 400) =>
  new SapError(message, status, JSON.stringify({ error: { message: { value: message } } }));

describe('patchInvoiceDraft', () => {
  beforeEach(() => {
    sapPatch.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it('keeps the attachment when SAP accepts the change', async () => {
    sapPatch.mockResolvedValueOnce(undefined);
    expect(await patchInvoiceDraft(sap, 10, draft, { U_SEND_State: 'A' })).toEqual({ attachmentCleared: false });
    expect(sapPatch).toHaveBeenCalledTimes(1);
    expect(sapPatch.mock.calls[0][2]).toEqual({ U_SEND_State: 'A' });
  });

  it.each(["Invalid attachment entry.  [ODRF.AtcEntry] , '374'", "Entrada de anexo no válida  [ODRF.AtcEntry] , '374'"])(
    'clears a broken attachment in the same change: %s',
    async (message) => {
      sapPatch.mockRejectedValueOnce(refusal(message)).mockResolvedValueOnce(undefined);
      expect(await patchInvoiceDraft(sap, 10, draft, { U_SEND_State: 'NAD' })).toEqual({ attachmentCleared: true });
      expect(sapPatch.mock.calls[1]).toEqual([
        sap,
        'Drafts(10)',
        { U_SEND_State: 'NAD', AttachmentEntry: null },
        false,
        { ifMatch: 'W/"1"' },
      ]);
    }
  );

  it('does not touch the attachment for any other error', async () => {
    for (const error of [refusal('Date deviates from permissible range'), refusal('Precondition failed', 412), new Error('network')]) {
      sapPatch.mockReset();
      sapPatch.mockRejectedValueOnce(error);
      await expect(patchInvoiceDraft(sap, 10, draft, { U_SEND_State: 'A' })).rejects.toBe(error);
      expect(sapPatch).toHaveBeenCalledTimes(1);
    }
  });

  it('does not repeat the change when the draft has no attachment', async () => {
    const error = refusal('Invalid attachment entry');
    sapPatch.mockRejectedValueOnce(error);
    await expect(patchInvoiceDraft(sap, 10, { AttachmentEntry: null }, { U_SEND_State: 'A' })).rejects.toBe(error);
    expect(sapPatch).toHaveBeenCalledTimes(1);
  });
});
