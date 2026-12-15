import { describe, expect, it } from 'vitest';
import { validateAttachments } from '../purchases/attachments';
import { attachmentFiles, canAttachToOffer, SALES_ATTACHMENT_RULES } from './attachments';

describe('sales offer annexes', () => {
  it('only while the offer draft is open and has no order', () => {
    expect(canAttachToOffer({ DocObjectCode: 'oOrders', DocumentStatus: 'bost_Open', U_SEND_State: 'AE' }).ok).toBe(true);
    expect(canAttachToOffer({ DocObjectCode: 'oOrders', DocumentStatus: 'bost_Open', U_SEND_State: 'A' }).ok).toBe(false);
    expect(canAttachToOffer({ DocObjectCode: 'oOrders', DocumentStatus: 'bost_Close', U_SEND_State: 'B' }).ok).toBe(false);
    expect(canAttachToOffer({ DocObjectCode: 'oPurchaseRequest', DocumentStatus: 'bost_Open' }).ok).toBe(false);
  });
  it('accepts PDF, images, Excel and Word; rejects other types', () => {
    const ok = validateAttachments([{ name: 'OC.pdf', size: 10 }, { name: 'lista.xlsx', size: 10 }, { name: 'carta.docx', size: 10 }], SALES_ATTACHMENT_RULES);
    expect(ok.rejected).toEqual([]);
    expect(validateAttachments([{ name: 'virus.exe', size: 10 }], SALES_ATTACHMENT_RULES).rejected[0].reason).toBe('type');
  });
  it('lists Attachments2 lines with their extension once', () => {
    expect(attachmentFiles({ Attachments2_Lines: [
      { LineNum: 1, FileName: 'ab12_OC_Nandu', FileExtension: 'pdf', AttachmentDate: '2026-12-01T00:00:00Z' },
      { LineNum: 2, FileName: 'x.pdf', FileExtension: 'pdf' },
    ] })).toEqual([
      { line: 1, name: 'ab12_OC_Nandu.pdf', date: '2026-12-01' },
      { line: 2, name: 'x.pdf', date: null },
    ]);
    expect(attachmentFiles(null)).toEqual([]);
  });
});
