import { NextResponse } from 'next/server';
import { requireApiPermission } from '@/lib/api-permissions/authenticate';
import { NEXO_GSS_CONFIG_PERMISSION } from '@/lib/api-permissions/constants';
import { buildSignedReportConfig } from '@/lib/nexo-gss/config';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * GET /api/integrations/nexo-gss/config (2026-11-30) — every 60 s Nexo GSS downloads the current
 * report views and report users. API client key with the nexo_gss_config_read permission.
 * 200: compact EdDSA JWS (application/jwt). Fails closed: any problem = 503 with no document.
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
