import { NextRequest, NextResponse } from 'next/server';
import { badRequest, forbidden, jsonNoStore, serverError } from '../../../../../lib/chat/http';
import { archivedProject, guardProject } from '../../../../../lib/chat/projects-guard';
import { capabilitiesFor } from '../../../../../lib/chat/projects-rules';
import { checkProjectLogo, PROJECT_LOGO_MAX_BYTES } from '../../../../../lib/proyectos/logo-rules';
import { deleteProjectLogo, getProjectLogo, isMissingLogoTableError, saveProjectLogo } from '../../../../../lib/proyectos/logo';

export const dynamic = 'force-dynamic';

/**
 * Project logo (2026-12-03).
 *
 *   GET    the image. Any member (an archived project, only its owner): same gate as the project.
 *   POST   multipart field «file» (PNG, JPEG or WebP, max 256 KB). Only the OWNER.
 *   DELETE removes it (initials are shown again). Only the OWNER.
 *
 * The type is detected from the bytes, never from the name or the browser's Content-Type.
 */
type Ctx = { params: Promise<{ id: string }> };

const MISSING_TABLE = 'Falta aplicar en esta base el script de logos de proyecto (2026-12-03-project-logo).';

export async function GET(_request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const guard = await guardProject(id, { allowArchived: true });
    if ('response' in guard) return guard.response;
    const logo = await getProjectLogo(guard.project.idProject);
    if (!logo) return jsonNoStore({ error: 'El proyecto no tiene logo.' }, { status: 404 });
    return new NextResponse(new Uint8Array(logo.image), {
      status: 200,
      headers: {
        'Content-Type': logo.contentType,
        // Private (members only). The URL carries ?v=<updated_at>, so a new logo is a new URL.
        'Cache-Control': 'private, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
      },
    });
  } catch (error) {
    return serverError('GET /api/proyectos/[id]/logo', error);
  }
}

export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const guard = await guardProject(id);
    if ('response' in guard) return guard.response;
    if (!capabilitiesFor(guard.project.role).edit) return forbidden('Solo el dueño del proyecto puede cambiar el logo.');
    if (guard.project.archived) return archivedProject();

    const declared = Number(request.headers.get('content-length') ?? 0);
    if (declared > PROJECT_LOGO_MAX_BYTES + 64 * 1024) return badRequest('El logo pesa más de 256 KB.');

    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!file || typeof file === 'string') return badRequest('Adjunte la imagen del logo en el campo «file».');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const check = checkProjectLogo(bytes);
    if (!check.ok) return badRequest(check.error);

    try {
      const version = await saveProjectLogo(guard.project.idProject, check.type, Buffer.from(bytes), guard.user.email);
      return jsonNoStore({ logoVersion: version });
    } catch (error) {
      if (isMissingLogoTableError(error)) return jsonNoStore({ error: MISSING_TABLE }, { status: 503 });
      throw error;
    }
  } catch (error) {
    return serverError('POST /api/proyectos/[id]/logo', error);
  }
}

export async function DELETE(_request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const guard = await guardProject(id);
    if ('response' in guard) return guard.response;
    if (!capabilitiesFor(guard.project.role).edit) return forbidden('Solo el dueño del proyecto puede quitar el logo.');
    if (guard.project.archived) return archivedProject();
    await deleteProjectLogo(guard.project.idProject);
    return jsonNoStore({ logoVersion: null });
  } catch (error) {
    return serverError('DELETE /api/proyectos/[id]/logo', error);
  }
}
