import { NextResponse } from 'next/server';
import { withMssqlPool } from '@/lib/mssqlPool';
import { ElectionsUnavailableError, candidatePhoto } from '@/lib/sst-elections/db';
import { PUBLIC_CODE_RE, PUBLIC_RULES, clientIp, limited } from '@/lib/sst-elections/publicApi';

// api-auth-audit: public SST committee voting page (/elecciones/<code>): photo of a candidate of that election only (code + candidate id), image types checked on upload, flood ceiling per IP

export async function GET(req: Request, { params }: { params: Promise<{ code: string; candidateId: string }> }) {
  const { code, candidateId } = await params;
  const cid = Number.parseInt(candidateId, 10);
  if (!PUBLIC_CODE_RE.test(code) || !Number.isInteger(cid) || cid <= 0) return new NextResponse(null, { status: 404 });
  const rate = limited(`sst-photo:${clientIp(req)}`, PUBLIC_RULES.photoFlood);
  if (rate) return rate;
  try {
    const photo = await withMssqlPool((pool) => candidatePhoto(pool, code, cid));
    if (!photo) return new NextResponse(null, { status: 404 });
    return new NextResponse(new Uint8Array(photo.bytes), {
      headers: {
        'Content-Type': photo.type,
        // The URL carries ?v=<size>: a new photo gets a new URL.
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
      },
    });
  } catch (err) {
    if (err instanceof ElectionsUnavailableError) return new NextResponse(null, { status: 404 });
    console.error('SST elections: photo failed:', err instanceof Error ? err.message : 'error');
    return new NextResponse(null, { status: 500 });
  }
}
