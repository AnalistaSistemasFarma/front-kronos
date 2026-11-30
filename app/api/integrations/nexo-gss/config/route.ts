import { NextResponse } from 'next/server';
import { requireApiPermission } from '@/lib/api-permissions/authenticate';
import { NEXO_GSS_CONFIG_PERMISSION } from '@/lib/api-permissions/constants';
import { buildSignedReportConfig } from '@/lib/nexo-gss/config';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * GET /api/integrations/nexo-gss/config (2026-11-30) — Nexo GSS descarga cada 60 s las vistas y
 * los usuarios de reportes vigentes. Llave de cliente de API con el permiso nexo_gss_config_read.
 * 200: JWS compacto EdDSA (application/jwt). Falla cerrado: cualquier problema = 503 sin documento.
 */
export async function GET(request: Request) {
  const auth = await requireApiPermission(request, NEXO_GSS_CONFIG_PERMISSION);
  if (!auth.ok) return auth.response;
  const result = await buildSignedReportConfig();
  if (result.status !== 'ok') {
    return NextResponse.json({ error: 'Configuración no disponible' }, { status: 503, headers: NO_STORE });
  }
  return new NextResponse(result.jws, {
    status: 200,
    headers: { 'Content-Type': 'application/jwt', ...NO_STORE },
  });
}
