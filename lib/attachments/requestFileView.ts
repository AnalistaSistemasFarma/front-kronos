const REQUEST_FILE = /^(\/api\/(?:requests-general\/attachment-file|integrations\/orion\/signed-file))\?(.+)$/;

/**
 * Address the file viewer reads for a file of a request, or null when the
 * address is not one of its two routes. Same route and same file as the
 * download, so the permissions and the signature stamps are the same.
 */
export function requestFileViewUrl(downloadUrl: string | null | undefined): string | null {
  const match = REQUEST_FILE.exec(downloadUrl ?? '');
  if (!match) return null;
  const query = new URLSearchParams(match[2]);
  query.delete('download');
  // The signed copy is always a PDF: it needs no preparation.
  if (match[1].endsWith('attachment-file')) query.set('preview', '1');
  return `${match[1]}?${query.toString()}`;
}
