import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../../auth/[...nextauth]/route';
import { hasClarificationAccess } from '../../../../../lib/export-po-clarification/access';
import { CLARIFICATION_PROCESS_NAME } from '../../../../../lib/export-po-clarification/constants';
import { canPublishToPortal, nationalFundTarget } from '../../../../../lib/portal-publications/access';
import { MAX_FILES_PER_PUBLISH, cleanFolderName } from '../../../../../lib/portal-publications/constants';
import {
  listFolders,
  listRequestPublications,
  publishFiles,
  requestBelongsToProcess,
} from '../../../../../lib/portal-publications/db';
import { StorageUnavailableError, requestFiles } from '../../../../../lib/portal-publications/files';

const NO_STORE = { 'Cache-Control': 'no-store' };
const FILE_ID_RE = /^[A-Za-z0-9!._-]{1,200}$/;

type Ctx = { params: Promise<{ id: string }> };

async function guard(ctx: Ctx) {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email ?? '';
  if (!email) return { error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) };
  if (!(await hasClarificationAccess(email))) {
    return { error: NextResponse.json({ error: 'No tiene acceso a este módulo' }, { status: 403 }) };
  }
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return { error: NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 }) };
  }
  if (!(await requestBelongsToProcess(id, CLARIFICATION_PROCESS_NAME))) {
    return { error: NextResponse.json({ error: 'No se encontró la aclaración' }, { status: 404 }) };
  }
  return { email, id };
}

/**
 * GET /api/export-po-clarification/:id/publications — what this request has published to the
 * national fund in the portal, whether the user can publish, and the folders already used.
 */
export async function GET(_req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if ('error' in g) return g.error;
    const target = nationalFundTarget();
    const [canPublish, items, folders] = await Promise.all([
      canPublishToPortal(g.email),
      listRequestPublications(g.id),
      target ? listFolders(target) : Promise.resolve([]),
    ]);
    return NextResponse.json({ canPublish, configured: target !== null, items, folders }, { headers: NO_STORE });
  } catch (error) {
    console.error('Error loading portal publications:', error);
    return NextResponse.json({ error: 'No se pudo cargar la información' }, { status: 500 });
  }
}

/**
 * POST /api/export-po-clarification/:id/publications — publishes attachments of the request to
 * the national fund. Body: { contract, lot, fileIds[] }. Only files that are attached to THIS
 * request are accepted (checked against its OneDrive folder).
 */
export async function POST(req: Request, ctx: Ctx) {
  try {
    const g = await guard(ctx);
    if ('error' in g) return g.error;
    if (!(await canPublishToPortal(g.email))) {
      return NextResponse.json({ error: 'No tiene permiso para publicar al portal' }, { status: 403 });
    }
    const target = nationalFundTarget();
    if (!target) {
      return NextResponse.json({ error: 'Falta configurar el cliente del Fondo Nacional en SynerLink' }, { status: 503 });
    }

    const body = (await req.json().catch(() => null)) as { contract?: unknown; lot?: unknown; fileIds?: unknown } | null;
    const contract = cleanFolderName(body?.contract);
    const lot = cleanFolderName(body?.lot);
    const fileIds = Array.isArray(body?.fileIds) ? [...new Set(body.fileIds.filter((f): f is string => typeof f === 'string'))] : [];
    if (!contract || !lot) {
      return NextResponse.json({ error: 'Escriba el contrato y el lote (sin barras ni caracteres especiales).' }, { status: 400 });
    }
    if (fileIds.length === 0 || fileIds.length > MAX_FILES_PER_PUBLISH || fileIds.some((f) => !FILE_ID_RE.test(f))) {
      return NextResponse.json({ error: `Elija entre 1 y ${MAX_FILES_PER_PUBLISH} documentos.` }, { status: 400 });
    }

    const attached = new Map((await requestFiles(g.id)).map((f) => [f.id, f.name]));
    const files = fileIds.map((id) => ({ id, name: attached.get(id) ?? '' }));
    if (files.some((f) => !f.name)) {
      return NextResponse.json({ error: 'Algún documento ya no está adjunto a la solicitud. Recargue e intente de nuevo.' }, { status: 409 });
    }

    const written = await publishFiles({ target, requestId: g.id, contract, lot, files, publishedBy: g.email });
    console.info(`[portal-publications] request=${g.id} published=${written} by=${g.email}`);
    return NextResponse.json({ ok: true, published: written }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof StorageUnavailableError) {
      return NextResponse.json({ error: 'No se pudo conectar con OneDrive. Intente más tarde.' }, { status: 502 });
    }
    console.error('Error publishing to the portal:', error);
    return NextResponse.json({ error: 'No se pudo publicar' }, { status: 500 });
  }
}
