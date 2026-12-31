// api-auth-audit: public any signed-in person can read the open-source font files of the interface.
import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { readUiFont } from '../../../../../lib/theme/uiFontStore';
import { authOptions } from '../../../auth/[...nextauth]/route';

export const runtime = 'nodejs';

/** Name of the family; empty (never in the list) when the address is malformed. */
function familyName(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return '';
  }
}

/**
 * GET /api/ui-fonts/<family>/<file>?v=1: a woff2 file of the interface font (lib/theme/uiFontStore.ts).
 * The content of an address never changes, so the browser keeps it for one year.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ family: string; file: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });

  const { family, file } = await params;
  try {
    const bytes = await readUiFont(familyName(family), file);
    if (!bytes) return NextResponse.json({ error: 'Letra no disponible' }, { status: 404 });
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'font/woff2',
        'Content-Length': String(bytes.length),
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('[ui-fonts]', error instanceof Error ? error.message : error);
    return NextResponse.json(
      { error: 'No se pudo cargar la letra. Intente de nuevo.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
