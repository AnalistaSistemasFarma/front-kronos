import { NextResponse } from 'next/server';
import { extractBearer } from '../../../../lib/integration/apiKeyAuth';
import { agentKeys, isValidAgentKey, validateAgentSample } from '../../../../lib/it-dashboard/serverAgent';
import { saveAgentSample } from '../../../../lib/it-dashboard/serverDb';

export const dynamic = 'force-dynamic';

/**
 * POST /api/it-dashboard/server-metrics  (Authorization: Bearer <IT_SERVER_AGENT_KEYS>)
 * Body: { host, cpuPct, memUsedPct, memTotalMb, uptimeHours, osName, disks: [{ name, sizeGb, freeGb }] }
 * Sent every 5 minutes by scripts/it-dashboard/server-agent.ps1 on each server.
 */
export async function POST(req: Request) {
  if (!agentKeys().length) return NextResponse.json({ error: 'Recepción no configurada' }, { status: 503 });
  if (!isValidAgentKey(extractBearer(req.headers.get('authorization')))) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }
  const text = await req.text().catch(() => '');
  if (text.length > 20_000) return NextResponse.json({ error: 'Cuerpo demasiado grande' }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
  }
  const v = validateAgentSample(body);
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
  try {
    await saveAgentSample(v.value);
    return NextResponse.json({ ok: true, host: v.value.host });
  } catch (err) {
    console.error('[it-dashboard/server-metrics] could not save:', err);
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 });
  }
}
