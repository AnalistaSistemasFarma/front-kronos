import { NextResponse } from 'next/server';
import { getOrionConfig, getOrionSignatureProfileUrl, buildOrionExternalRef } from '@/lib/orion/config';
import { getOrionDocumentByRef } from '@/lib/orion/client';
import { requireDashboardAdminOrIntegrationApi } from '@/lib/dashboard/dashboardAccess';

/**
 * GET /api/integrations/orion/health — quick diagnosis of the Orion integration.
 * It shows internal configuration (API base URL, tenant map), so it needs an
 * admin session or the integration API key (Authorization: Bearer).
 */
export async function GET(req: Request) {
  const auth = await requireDashboardAdminOrIntegrationApi(req);
  if (!auth.ok) return auth.response;

  const cfg = getOrionConfig();
  if (!cfg.enabled) {
    return NextResponse.json(
      {
        ok: false,
        error: 'ORION_API_BASE_URL u ORION_INTEGRATION_API_KEY no configurados',
        config: {
          apiBaseUrl: cfg.apiBaseUrl,
          embedOrigin: cfg.embedOrigin,
          tenantMapKeys: Object.keys(cfg.tenantMap),
        },
      },
      { status: 503 }
    );
  }

  let orionReachable = false;
  let orionError: string | null = null;
  try {
    const probe = await getOrionDocumentByRef(buildOrionExternalRef(0));
    orionReachable = probe.status !== 0;
    if (!probe.ok && probe.status >= 500) {
      orionError = probe.error || `HTTP ${probe.status}`;
    } else {
      orionReachable = true;
    }
  } catch (e) {
    orionError = e instanceof Error ? e.message : 'Error de red';
  }

  return NextResponse.json({
    ok: orionReachable,
    orionReachable,
    orionError,
    signatureProfileUrl: getOrionSignatureProfileUrl(),
    config: {
      apiBaseUrl: cfg.apiBaseUrl,
      embedOrigin: cfg.embedOrigin,
      tenantMap: cfg.tenantMap,
      hasApiKey: Boolean(cfg.integrationApiKey),
    },
  });
}
