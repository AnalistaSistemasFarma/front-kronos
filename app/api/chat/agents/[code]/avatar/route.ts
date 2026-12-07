import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../../../../lib/prisma';
import { findManagedAgent, removeAgentPhoto, saveAgentPhoto } from '../../../../../../lib/avatar/service';
import { sniffPhotoMime } from '../../../../../../lib/avatar/photo-signature';
import { getChatAccess, invalidateChatAccessCache } from '../../../../../../lib/chat/access';
import {
  badRequest,
  forbidden,
  jsonNoStore,
  resolveSessionUser,
  serverError,
  unauthorized,
} from '../../../../../../lib/chat/http';
import {
  AVATAR_MIMES_PERMITIDOS,
  MAX_AVATAR_BYTES,
} from '../../../../../../lib/chat/client';

/**
 * FOTO DE UN AGENTE — leer y reemplazar.
 *
 *   GET  /api/chat/agents/<code>/avatar        → la imagen
 *   POST   /api/chat/agents/<code>/avatar      → replaces it (administrator, owner or assignee: findManagedAgent)
 *   DELETE /api/chat/agents/<code>/avatar      → removes it, back to the drawn avatar (same gate)
 *
 * Por qué la imagen se sirve desde aquí y no desde /public: Next resuelve esa
 * carpeta con una lista armada en tiempo de compilación, así que un archivo
 * copiado al servidor da 404 hasta el siguiente despliegue. Con eso, un botón
 * de "cambiar la foto" sería mentira. Ver la migración agent_avatar_blob.
 */

/** Un agente que la persona pueda ver, resuelto por `code`. */
async function agenteVisible(code: string, userEmail: string) {
  const access = await getChatAccess(userEmail);
  if (!access.canUseChat) return null;
  // El alcance sale de getChatAccess, no del `code` que llegó por la URL: así
  // nadie puede sondear la existencia de agentes que no le corresponden.
  return access.agents.find((a) => a.code === code) ?? null;
}

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  try {
    const user = await resolveSessionUser();
    if (!user) return unauthorized();

    const { code } = await params;
    if (!(await agenteVisible(code, user.email))) return forbidden();

    const row = await prisma.agent.findUnique({
      where: { code },
      select: { avatar_blob: true, avatar_mime: true, avatar_updated_at: true },
    });

    if (!row?.avatar_blob || !row.avatar_updated_at) {
      // 404 y no un error: la interfaz cae al avatar por inicial, que es el
      // camino normal de casi todos los agentes.
      return NextResponse.json({ error: 'Este agente no tiene foto.' }, { status: 404 });
    }

    const bytes = Buffer.from(row.avatar_blob);
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': row.avatar_mime ?? 'image/jpeg',
        'Content-Length': String(bytes.byteLength),
        // Caché agresiva Y correcta: la URL lleva ?v=<fecha de subida>, así que
        // al reemplazar la foto cambia la URL y el navegador pide la nueva. Es
        // privada porque la imagen solo la puede ver quien tenga el agente.
        'Cache-Control': 'private, max-age=31536000, immutable',
        ETag: `"${row.avatar_updated_at.getTime()}"`,
      },
    });
  } catch (error) {
    return serverError('GET /api/chat/agents/[code]/avatar', error);
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  try {
    const user = await resolveSessionUser();
    if (!user) return unauthorized();

    // The real gate: the whole company sees an agent's face. Since 2026-12-04
    // the same rule as the Profile avatar (findManagedAgent): administrator,
    // owner in the agent profile, or the person it is assigned to when it is
    // THEIR assistant (nobody else operates it). Hiding the button protects nothing.
    const { code } = await params;
    const managed = await findManagedAgent(user.email, code);
    if (!managed) {
      return forbidden('Solo un administrador, su responsable o la persona a la que está asignado pueden cambiar la foto de este asistente.');
    }
    const form = await request.formData();
    const archivo = form.get('file');
    if (!(archivo instanceof File)) return badRequest('Falta la imagen.');

    const mime = (archivo.type || '').toLowerCase();
    if (!AVATAR_MIMES_PERMITIDOS.includes(mime)) {
      return badRequest(`Formato no admitido (${mime || 'desconocido'}). Use JPG, PNG o WebP.`);
    }
    if (archivo.size > MAX_AVATAR_BYTES) {
      // El navegador ya la reduce a 512×512 antes de subirla; si llega grande,
      // es que la subió otra cosa. Se rechaza en el servidor de todas formas:
      // una validación que solo vive en el cliente no es una validación.
      return badRequest('La imagen es muy grande. El tope es 512 KB.');
    }
    if (archivo.size === 0) return badRequest('La imagen llegó vacía.');

    const bytes = Buffer.from(await archivo.arrayBuffer());
    // The declared type is only a hint: the bytes must really be a JPEG, PNG
    // or WebP (an SVG or HTML renamed to .jpg is rejected here).
    const realMime = sniffPhotoMime(bytes);
    if (!realMime || realMime !== mime) {
      return badRequest('El archivo no es una imagen JPG, PNG o WebP válida.');
    }

    const version = await saveAgentPhoto(managed, user.email, bytes, realMime);
    // El catálogo de agentes va en caché (lib/chat/access.ts): que la foto nueva se vea ya.
    invalidateChatAccessCache();

    // Se devuelve la versión para que la interfaz refresque la imagen sin
    // recargar: la URL nueva (?v=…) es distinta de la que tenía en caché.
    return jsonNoStore({ ok: true, avatarVersion: version });
  } catch (error) {
    return serverError('POST /api/chat/agents/[code]/avatar', error);
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  try {
    const user = await resolveSessionUser();
    if (!user) return unauthorized();

    const { code } = await params;
    const managed = await findManagedAgent(user.email, code);
    if (!managed) {
      return forbidden('Solo un administrador, su responsable o la persona a la que está asignado pueden quitar la foto de este asistente.');
    }
    const avatarUrl = await removeAgentPhoto(managed, user.email);
    invalidateChatAccessCache();
    return jsonNoStore({ ok: true, avatarUrl });
  } catch (error) {
    return serverError('DELETE /api/chat/agents/[code]/avatar', error);
  }
}
