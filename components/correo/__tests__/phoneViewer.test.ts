import { describe, expect, it } from 'vitest';
import { opensInPhoneViewer, urlAdjunto } from '../correoClient';
import { urlVistaAdjunto } from '../../../lib/chat/visor';

describe('mail attachments in the phone viewer', () => {
  it.each([
    ['application/pdf', 'a.pdf', true],
    ['application/octet-stream', 'a.PDF', true],
    ['image/jpeg; name=x', 'a.jpg', true],
    ['image/heic', 'a.heic', false],
    ['application/octet-stream', 'a.png', false],
    ['application/pdf', 'a.docx', false],
    ['image/svg+xml', 'a.svg', false],
    ['text/html', 'a.pdf', false],
  ])('%s %s: %s', (type, name, expected) => expect(opensInPhoneViewer(type, name)).toBe(expected));

  it('reads the same attachment as the download', () => {
    const url = urlAdjunto('MSG+1/=', 'ADJ&2');
    expect(urlVistaAdjunto(url)).toBe(urlAdjunto('MSG+1/=', 'ADJ&2', true));
  });
});
