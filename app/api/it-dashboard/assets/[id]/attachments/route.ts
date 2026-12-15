import { NextResponse } from 'next/server';
import { parseAttachment } from '../../../../../../lib/it-dashboard/attachments';
import {
  createAttachment,
  deleteAttachment,
  listAttachments,
  loadAttachmentFile,
} from '../../../../../../lib/it-dashboard/attachmentsDb';
import { assetExists } from '../../../../../../lib/it-dashboard/photoDb';
import { NO_STORE, itDashboardUser, positiveId } from '../../../_guard';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

async function guard(ctx: Ctx): Promise<{ email: string; assetId: number } | NextResponse> {
  const user = await itDashboardUser();
  if (user instanceof NextResponse) return user;
  const assetId = positiveId((await ctx.params).id);
  if (assetId == null) return NextResponse.json({ error: 'Activo inválido.' }, { status: 400 });
  if (!(await assetExists(assetId))) return NextResponse.json({ error: 'Activo no encontrado.' }, { status: 404 });
  return { email: user, assetId };
}

/**
 * GET /api/it-dashboard/assets/[id]/attachments          → list of files
 * GET /api/it-dashboard/assets/[id]/attachments?file=N   → download one file
 */
export async function GET(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    const fileParam = new URL(req.url).searchParams.get('file');
    if (fileParam != null) {
      const fileId = positiveId(fileParam);
      if (fileId == null) return NextResponse.json({ error: 'Archivo inválido.' }, { status: 400 });
      const file = await loadAttachmentFile(g.assetId, fileId);
      if (!file) return NextResponse.json({ error: 'Archivo no encontrado.' }, { status: 404 });
      return new NextResponse(new Uint8Array(file.content), {
        status: 200,
        headers: {
          'Content-Type': file.mime,
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    return NextResponse.json({ attachments: await listAttachments(g.assetId) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET asset attachments:', err);
    return NextResponse.json({ error: 'No se pudieron cargar los archivos.' }, { status: 500 });
  }
}

/** POST { fileName, data (base64), note } — attaches a file to the asset. */
export async function POST(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    const p = parseAttachment(await req.json().catch(() => null));
    if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 });
    await createAttachment(g.assetId, p.fileName, p.mime, p.bytes, p.note, g.email);
    return NextResponse.json({ attachments: await listAttachments(g.assetId) }, { status: 201, headers: NO_STORE });
  } catch (err) {
    console.error('Error POST asset attachments:', err);
    return NextResponse.json({ error: 'No se pudo adjuntar el archivo.' }, { status: 500 });
  }
}

/** DELETE ?file=N — removes a file of the asset. */
export async function DELETE(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if (g instanceof NextResponse) return g;
    const fileId = positiveId(new URL(req.url).searchParams.get('file'));
    if (fileId == null) return NextResponse.json({ error: 'Archivo inválido.' }, { status: 400 });
    if (!(await deleteAttachment(g.assetId, fileId))) return NextResponse.json({ error: 'Archivo no encontrado.' }, { status: 404 });
    return NextResponse.json({ attachments: await listAttachments(g.assetId) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error DELETE asset attachments:', err);
    return NextResponse.json({ error: 'No se pudo eliminar el archivo.' }, { status: 500 });
  }
}
