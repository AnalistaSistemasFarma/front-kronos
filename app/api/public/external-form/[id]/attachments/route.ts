import { NextResponse } from 'next/server';
import { oneDriveRoot } from '@/lib/onedrive/root';
import { useGetMicrosoftToken as getMicrosoftToken } from '@/components/microsoft-365/useGetMicrosoftToken';
import {
  ensureOneDriveFolderPath,
  listOneDriveFolderFileNames,
  uniqueOneDriveFileName,
  uploadAnySizeToOneDriveFolder,
} from '@/lib/onedrive/graphFolderUpload';
import { sanitizeOneDriveName } from '@/lib/onedriveName';
import { getPool, sql } from '@/lib/mssqlPool';
import { readClientOrigin } from '@/lib/chat/client-origin';
import { SgcRateLimiter } from '@/lib/sgc/rateLimit';
import { isVigilanceModuleKey } from '@/lib/pharmacovigilance/constants';
import { recordEvent } from '@/lib/pharmacovigilance/casesDb';
import { MAX_EVIDENCE_BYTES, MAX_EVIDENCE_FILES, evidenceFileError, verifyUploadToken } from '@/lib/pharmacovigilance/publicUpload';

// api-auth-audit: public vigilance form evidence upload (/formulario-externo) for people without an account; needs the short-lived signed token the submit route returns for the request just created from this external vigilance process, max 5 files of 25 MB (photo/video/PDF), rate limit per IP

const limiter = new SgcRateLimiter(2_000);
const RATE_RULE = { max: 20, windowMs: 10 * 60_000 };

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const processId = Number.parseInt(id, 10);
  if (!processId || Number.isNaN(processId)) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });

  // Reject big bodies before reading them (one file per call).
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > MAX_EVIDENCE_BYTES + 64 * 1024) {
    return NextResponse.json({ error: 'El archivo supera el máximo de 25 MB.' }, { status: 413 });
  }

  const rate = limiter.check(`pv-evidence:${readClientOrigin(req).clientIp ?? 'unknown'}`, RATE_RULE, Date.now());
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Demasiados archivos seguidos. Espere un momento.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
    );
  }

  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) return NextResponse.json({ error: 'La carga de archivos no está disponible.' }, { status: 503 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Archivo no válido' }, { status: 400 });
  }
  const requestId = verifyUploadToken(secret, form.get('token'), processId);
  if (!requestId) {
    return NextResponse.json({ error: 'El permiso para adjuntar venció. Envíe los archivos respondiendo el correo de acuse.' }, { status: 403 });
  }
  const file = form.get('file');
  if (!(file instanceof Blob)) return NextResponse.json({ error: 'No se envió el archivo' }, { status: 400 });
  const name = typeof (file as File).name === 'string' && (file as File).name ? (file as File).name : 'archivo';
  const invalid = evidenceFileError(name, file.type, file.size);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

  try {
    const pool = await getPool();
    // The request must come from this external vigilance form (the token already binds both ids).
    const r = await pool
      .request()
      .input('req', sql.Int, requestId)
      .input('proc', sql.Int, processId)
      .query(`
        SELECT TOP 1 cr.module_key
        FROM requests_general rg
        INNER JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
        INNER JOIN process_category pc ON pc.id = pcrg.id_process_category
        INNER JOIN category_request cr ON cr.id = pc.id_category_request
        WHERE rg.id = @req AND pc.id = @proc AND pc.is_external = 1
      `);
    if (!isVigilanceModuleKey(r.recordset[0]?.module_key)) {
      return NextResponse.json({ error: 'Formulario no disponible' }, { status: 404 });
    }

    const token = await getMicrosoftToken();
    if (!token) return NextResponse.json({ error: 'La carga de archivos no está disponible.' }, { status: 503 });

    // Same folder as the request attachments in SynerLink (storagePath SG, entity Request).
    const segments = [oneDriveRoot(), 'TEC', 'SG', `Request-${requestId}`];
    const folderId = await ensureOneDriveFolderPath(token, segments);
    const existing = await listOneDriveFolderFileNames(token, segments);
    if (existing.size >= MAX_EVIDENCE_FILES) {
      return NextResponse.json({ error: `Solo se pueden adjuntar ${MAX_EVIDENCE_FILES} archivos.` }, { status: 409 });
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_EVIDENCE_BYTES) {
      return NextResponse.json({ error: `${name}: tamaño no válido.` }, { status: 400 });
    }
    const uploadName = uniqueOneDriveFileName(sanitizeOneDriveName(name) || `evidencia-${Date.now()}`, existing);
    const item = await uploadAnySizeToOneDriveFolder(token, folderId, uploadName, bytes, file.type || undefined);

    // Case history: who handles the case sees that evidence arrived (skipped when tables are missing).
    await recordEvent(pool, {
      requestId,
      type: 'note',
      visibility: 'internal',
      channel: 'web',
      message: `El reportante adjuntó un archivo: ${String(item.name ?? uploadName)}`,
      userName: 'Sistema',
    }).catch(() => undefined);

    return NextResponse.json({ ok: true, name: String(item.name ?? uploadName) }, { status: 201 });
  } catch (err) {
    console.error('vigilance evidence upload failed:', (err as Error).message);
    return NextResponse.json({ error: 'No se pudo adjuntar el archivo.' }, { status: 500 });
  }
}
