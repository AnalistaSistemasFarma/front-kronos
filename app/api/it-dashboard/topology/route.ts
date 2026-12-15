import { NextResponse } from 'next/server';
import { findAllowedCompany } from '../../../../lib/it-dashboard/internetDb';
import { isTopologyKind } from '../../../../lib/it-dashboard/topology';
import {
  createTopologyNode,
  deleteTopologyBranch,
  loadTopology,
  loadTopologyOptions,
  nodeInCompany,
  refAlreadyInTopology,
  refBelongsToCompany,
} from '../../../../lib/it-dashboard/topologyDb';
import { NO_STORE, itDashboardUser, positiveId } from '../_guard';

export const dynamic = 'force-dynamic';

async function companyFrom(raw: unknown): Promise<number | NextResponse> {
  const companyId = positiveId(String(raw ?? ''));
  if (companyId == null || (await findAllowedCompany(companyId)) == null) {
    return NextResponse.json({ error: 'Elija una empresa.' }, { status: 400 });
  }
  return companyId;
}

/**
 * GET /api/it-dashboard/topology?company=N                      → nodes of the topology
 * GET /api/it-dashboard/topology?company=N&options=asset|software|provider → items that can be added
 */
export async function GET(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const params = new URL(req.url).searchParams;
    const companyId = await companyFrom(params.get('company'));
    if (companyId instanceof NextResponse) return companyId;
    const group = params.get('options');
    if (group != null) {
      if (group !== 'asset' && group !== 'software' && group !== 'provider') {
        return NextResponse.json({ error: 'Grupo inválido.' }, { status: 400 });
      }
      return NextResponse.json({ options: await loadTopologyOptions(companyId, group) }, { headers: NO_STORE });
    }
    return NextResponse.json({ nodes: await loadTopology(companyId) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error GET /api/it-dashboard/topology:', err);
    return NextResponse.json({ error: 'No se pudo cargar la topología.' }, { status: 500 });
  }
}

/** POST { companyId, kind, refId, parentId? } — adds an asset, software or provider to the topology. */
export async function POST(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const companyId = await companyFrom(body?.companyId);
    if (companyId instanceof NextResponse) return companyId;
    const kind = body?.kind;
    const refId = positiveId(String(body?.refId ?? ''));
    if (!isTopologyKind(kind) || refId == null || !(await refBelongsToCompany(kind, refId, companyId))) {
      return NextResponse.json({ error: 'El elemento no pertenece a esta empresa.' }, { status: 400 });
    }
    if (await refAlreadyInTopology(kind, refId, companyId)) {
      return NextResponse.json({ error: 'Ese elemento ya está en la topología.' }, { status: 409 });
    }
    let parentId: number | null = null;
    if (body?.parentId != null && body.parentId !== '') {
      parentId = positiveId(String(body.parentId));
      if (parentId == null || !(await nodeInCompany(parentId, companyId))) {
        return NextResponse.json({ error: 'El elemento de conexión no es válido.' }, { status: 400 });
      }
    }
    await createTopologyNode(companyId, kind, refId, parentId, user);
    return NextResponse.json({ nodes: await loadTopology(companyId) }, { status: 201, headers: NO_STORE });
  } catch (err) {
    console.error('Error POST /api/it-dashboard/topology:', err);
    return NextResponse.json({ error: 'No se pudo agregar el elemento a la topología.' }, { status: 500 });
  }
}

/** DELETE ?company=N&node=M — removes a node and everything connected below it. */
export async function DELETE(req: Request) {
  try {
    const user = await itDashboardUser();
    if (user instanceof NextResponse) return user;
    const params = new URL(req.url).searchParams;
    const companyId = await companyFrom(params.get('company'));
    if (companyId instanceof NextResponse) return companyId;
    const nodeId = positiveId(params.get('node'));
    if (nodeId == null) return NextResponse.json({ error: 'Elemento inválido.' }, { status: 400 });
    if ((await deleteTopologyBranch(nodeId, companyId)) === 0) {
      return NextResponse.json({ error: 'Elemento no encontrado.' }, { status: 404 });
    }
    return NextResponse.json({ nodes: await loadTopology(companyId) }, { headers: NO_STORE });
  } catch (err) {
    console.error('Error DELETE /api/it-dashboard/topology:', err);
    return NextResponse.json({ error: 'No se pudo quitar el elemento.' }, { status: 500 });
  }
}
