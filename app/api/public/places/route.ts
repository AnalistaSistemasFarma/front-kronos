import { NextResponse } from 'next/server';
import { readClientOrigin } from '@/lib/chat/client-origin';
import { SgcRateLimiter } from '@/lib/sgc/rateLimit';
import { loadWorldPlaces, searchWorldPlaces } from '@/lib/pharmacovigilance/worldPlaces';

// api-auth-audit: public search of world city names (GeoNames, public data) for the external vigilance forms when the country has no own list; no personal data, query 2-60 chars, 15 results, rate limit per IP

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const limiter = new SgcRateLimiter(5_000);
const RATE_RULE = { max: 120, windowMs: 60_000 };

/** GET ?q=: up to 15 places of the world whose name matches. { available: false } without the data file. */
export async function GET(req: Request) {
  const rate = limiter.check(`world-places:${readClientOrigin(req).clientIp ?? 'unknown'}`, RATE_RULE, Date.now());
  if (!rate.allowed) {
    return NextResponse.json({ error: 'Demasiadas búsquedas seguidas.' }, { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } });
  }
  const q = (new URL(req.url).searchParams.get('q') ?? '').trim();
  if (q.length < 2 || q.length > 60) return NextResponse.json({ available: true, results: [] });

  const data = loadWorldPlaces();
  if (!data) return NextResponse.json({ available: false, results: [] });
  return NextResponse.json(
    { available: true, results: searchWorldPlaces(data, q, 15) },
    { headers: { 'Cache-Control': 'public, max-age=86400' } }
  );
}
