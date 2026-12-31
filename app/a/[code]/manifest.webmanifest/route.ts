import { NextResponse } from 'next/server';
import { resolveAgentAppAccess } from '../../../../lib/agent-app/access';
import { agentIconSrc } from '../../../../lib/agent-app/icons';
import { agentAppManifest } from '../../../../lib/agent-app/manifest';
import { esEntornoPruebas } from '../../../../lib/entorno';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } as const;

/** Manifest of the app of one agent. Only for the person who can chat with it. */
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const access = await resolveAgentAppAccess((await params).code);
  if (access.status === 'error') return NextResponse.json({ error: 'Intente de nuevo.' }, { status: 503, headers: NO_STORE });
  if (access.status !== 'ok') return NextResponse.json({ error: 'No encontrado.' }, { status: 404, headers: NO_STORE });

  const [any192, any512, maskable512] = await Promise.all([
    agentIconSrc(access.agent, '192'),
    agentIconSrc(access.agent, '512'),
    agentIconSrc(access.agent, 'maskable-512'),
  ]);
  return new NextResponse(JSON.stringify(agentAppManifest(access.agent, { any192, any512, maskable512 }, esEntornoPruebas())), {
    headers: { ...NO_STORE, 'Content-Type': 'application/manifest+json; charset=utf-8' },
  });
}
