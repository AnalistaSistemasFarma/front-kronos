import { NextResponse } from 'next/server';
import { getTargetPublication } from '../../../../../lib/portal-publications/db';
import { StorageUnavailableError, publishedFileContent } from '../../../../../lib/portal-publications/files';
import { NO_STORE, portalGuard } from '../../../../../lib/portal-publications/portal-auth';

export const dynamic = 'force-dynamic';

/** RFC 5987 file name for Content-Disposition (ASCII fallback + UTF-8). */
function disposition(kind: 'inline' | 'attachment', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/**
 * GET /api/portal-publications/:id/file[?download=1] — content of a published document, only if
 * it is published (not withdrawn) to the third party of the token and still attached to its request.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = portalGuard(request, 'publications:read');
  if (!auth.ok) return auth.response;
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'No encontrado' }, { status: 404, headers: NO_STORE });
  try {
    const { company, cardCode } = auth.claims;
    const publication = await getTargetPublication(id, { company, cardCode });
    if (!publication) return NextResponse.json({ error: 'No encontrado' }, { status: 404, headers: NO_STORE });
    const file = await publishedFileContent(publication.requestId, publication.fileId);
    if (!file) return NextResponse.json({ error: 'No encontrado' }, { status: 404, headers: NO_STORE });
    const download = new URL(request.url).searchParams.get('download') === '1';
    const isPdf = /pdf/i.test(file.contentType);
    return new NextResponse(new Uint8Array(file.buffer), {
      headers: {
        ...NO_STORE,
        // Only PDFs open in the browser; anything else is always downloaded.
        'Content-Type': isPdf ? 'application/pdf' : 'application/octet-stream',
        'Content-Disposition': disposition(download || !isPdf ? 'attachment' : 'inline', publication.fileName),
        'Content-Length': String(file.buffer.byteLength),
      },
    });
  } catch (error) {
    if (error instanceof StorageUnavailableError) {
      return NextResponse.json({ error: 'No disponible' }, { status: 502, headers: NO_STORE });
    }
    console.error('Error serving a portal publication:', error);
    return NextResponse.json({ error: 'No disponible' }, { status: 500, headers: NO_STORE });
  }
}
