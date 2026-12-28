import { describe, expect, it } from 'vitest';
import { requestFileViewUrl } from '../requestFileView';
import { urlVistaAdjunto } from '../../chat/visor';

describe('requestFileViewUrl', () => {
  it('asks the same route for the preview of the same file', () => {
    const url = requestFileViewUrl('/api/requests-general/attachment-file?requestId=5&fileId=F%211&download=1');
    expect(url).toBe('/api/requests-general/attachment-file?requestId=5&fileId=F%211&preview=1');
    expect(urlVistaAdjunto('/api/requests-general/attachment-file?requestId=5&fileId=a', 'pdf')).toBe(
      '/api/requests-general/attachment-file?requestId=5&fileId=a&preview=1&como=pdf' // english-check-ignore: chat viewer contract
    );
  });

  it('keeps the version of a signed copy', () => {
    expect(requestFileViewUrl('/api/integrations/orion/signed-file?requestId=5&fileId=a&versionId=v2&download=1')).toBe(
      '/api/integrations/orion/signed-file?requestId=5&fileId=a&versionId=v2'
    );
  });

  it.each([null, '', '#', '/api/invoices/file?id=1', 'https://example.com/api/requests-general/attachment-file?requestId=5'])('ignores %s', (url) =>
    expect(requestFileViewUrl(url)).toBeNull()
  );
});
