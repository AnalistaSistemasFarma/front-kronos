import { NextResponse } from 'next/server';
import { readIconToken } from '../../../../../lib/agent-app/icon-token';
import { agentIconPng } from '../../../../../lib/agent-app/icons';
import { currentSource, findIconAgent } from '../../../../../lib/agent-app/image';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const COMMON_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; sandbox",
} as const;

/** One answer for every bad link: it does not say if the agent exists. */
function notFound() {
  return NextResponse.json({ error: 'No encontrado.' }, { status: 404, headers: { ...COMMON_HEADERS, 'Cache-Control': 'no-store' } });
}

/**
 * GET /api/agent-app/icon/<token> → square PNG of the icon of one agent.
 *
 * No session on purpose: the phone may ask for the icon without cookies. The signed link is the permission
 * (lib/agent-app/icon-token.ts), and it stops working when the image changes or the agent is retired.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const claims = readIconToken((await params).token);
  if (!claims) return notFound();
  try {
    const agent = await findIconAgent(claims.idAgent);
    if (!agent || currentSource(agent).version !== claims.version) return notFound();
    const png = await agentIconPng(agent, claims.variant);
    return new NextResponse(new Uint8Array(png), {
      headers: {
        ...COMMON_HEADERS,
        'Content-Type': 'image/png',
        'Content-Length': String(png.byteLength),
        'Cache-Control': 'private, max-age=86400',
      },
    });
  } catch (error) {
    console.error('[agent-app] icon', error);
    return NextResponse.json({ error: 'Intente de nuevo.' }, { status: 503, headers: { ...COMMON_HEADERS, 'Cache-Control': 'no-store' } });
  }
}
