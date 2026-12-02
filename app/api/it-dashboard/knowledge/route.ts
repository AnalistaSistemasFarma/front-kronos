import { NextResponse } from 'next/server';
import { parseAttachment } from '../../../../lib/it-dashboard/attachments';
import { hasManualsType, isKnowledgeTarget, type KnowledgeTarget } from '../../../../lib/it-dashboard/knowledge';
import {
  createKnowledgeFile,
  deleteKnowledgeFile,
  listKnowledgeFiles,
  loadKnowledgeFile,
} from '../../../../lib/it-dashboard/knowledgeDb';
import { loadAssetTypeName } from '../../../../lib/it-dashboard/serverDb';
import { loadSoftwareById } from '../../../../lib/it-dashboard/softwareDb';
import { NO_STORE, itDashboardUser, positiveId } from '../_guard';

export const dynamic = 'force-dynamic';

/** Session + subprocess + an existing software record or a hardware type that keeps manuals. */
async function guard(req: Request): Promise<{ email: string; target: KnowledgeTarget; id: number; params: URLSearchParams } | NextResponse> {
  const user = await itDashboardUser();
  if (user instanceof NextResponse) return user;
  const params = new URL(req.url).searchParams;
  const target = params.get('type');
  const id = positiveId(params.get('id'));
  if (!isKnowledgeTarget(target) || id == null) return NextResponse.json({ error: 'Registro inválido.' }, { status: 400 });
  if (target === 'software') {
    if (!(await loadSoftwareById(id))) return NextResponse.json({ error: 'Registro no encontrado.' }, { status: 404 });
  } else {
    const asset = await loadAssetTypeName(id);
    if (!asset) return NextResponse.json({ error: 'Activo no encontrado.' }, { status: 404 });
    if (!hasManualsType(asset.type)) {
      return NextResponse.json({ error: 'Los manuales aplican a impresoras, teléfonos IP, escáneres, biométricos y cámaras.' }, { status: 400 });
    }
  }
  return { email: user, target, id, params };
}

/** GET ?type=software|asset&id=N → files · &file=F → download */
export async function GET(req: Request) {
  try {
    const g = await guard(req);
    if (g instanceof NextResponse) return g;
    const fileParam = g.params.get('file');
    if (fileParam != null) {
      const fileId = positiveId(fileParam);
      if (fileId == null) return NextResponse.json({ error: 'Archivo inválido.' }, { status: 400 });
      const file = await loadKnowledgeFile(g.target, g.id, fileId);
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
    return NextResponse.json({ attachments: await listKnowledgeFiles(g.target, g.id) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET knowledge:', err);
    return NextResponse.json({ error: 'No se pudieron cargar los manuales.' }, { status: 500 });
  }
}

/** POST { fileName, data, note } — adds a manual / configuration file. */
export async function POST(req: Request) {
  try {
    const g = await guard(req);
    if (g instanceof NextResponse) return g;
    const p = parseAttachment(await req.json().catch(() => null));
    if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 });
    await createKnowledgeFile(g.target, g.id, p, g.email);
    return NextResponse.json({ attachments: await listKnowledgeFiles(g.target, g.id) }, { status: 201, headers: NO_STORE });
  } catch (err) {
    console.error('Error POST knowledge:', err);
    return NextResponse.json({ error: 'No se pudo adjuntar el manual.' }, { status: 500 });
  }
}

/** DELETE ?type=…&id=N&file=F */
export async function DELETE(req: Request) {
  try {
    const g = await guard(req);
    if (g instanceof NextResponse) return g;
    const fileId = positiveId(g.params.get('file'));
    if (fileId == null) return NextResponse.json({ error: 'Archivo inválido.' }, { status: 400 });
    if (!(await deleteKnowledgeFile(g.target, g.id, fileId))) return NextResponse.json({ error: 'Archivo no encontrado.' }, { status: 404 });
    return NextResponse.json({ attachments: await listKnowledgeFiles(g.target, g.id) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error DELETE knowledge:', err);
    return NextResponse.json({ error: 'No se pudo eliminar el manual.' }, { status: 500 });
  }
}
