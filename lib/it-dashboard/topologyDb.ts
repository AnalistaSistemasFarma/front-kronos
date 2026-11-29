import { prisma } from '../prisma';
import type { TopologyNode } from './topology';

/** Table it_topology_node (prisma/manual/2026-11-29-it-dashboard-topology.sql). */

export async function loadTopology(companyId: number): Promise<TopologyNode[]> {
  const rows = await prisma.$queryRaw<TopologyNode[]>`
    SELECT n.id, n.parent_id AS parentId, n.id_asset AS assetId,
           a.name, a.label, a.serial, a.model, ta.type_asset AS type, sa.subtype_asset AS subtype,
           sta.status_asset AS status, ua.username_asset AS [user], a.site
    FROM it_topology_node n
    JOIN assets a ON a.id = n.id_asset
    LEFT JOIN subtype_asset sa ON sa.id = a.id_subtype_asset
    LEFT JOIN type_asset ta ON ta.id = sa.id_type_asset
    LEFT JOIN status_asset sta ON sta.id = a.id_status_asset
    LEFT JOIN user_asset ua ON ua.id = a.id_user_asset
    WHERE n.id_company = ${companyId}
    ORDER BY n.id
  `;
  return rows.map((r) => ({
    ...r,
    id: Number(r.id),
    parentId: r.parentId == null ? null : Number(r.parentId),
    assetId: Number(r.assetId),
  }));
}

/** True when the asset belongs to the company. */
export async function assetBelongsToCompany(assetId: number, companyId: number): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ id: number }>>`
    SELECT id FROM assets WHERE id = ${assetId} AND id_company_asset = ${companyId}
  `;
  return rows.length > 0;
}

export async function nodeInCompany(nodeId: number, companyId: number): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ id: number }>>`
    SELECT id FROM it_topology_node WHERE id = ${nodeId} AND id_company = ${companyId}
  `;
  return rows.length > 0;
}

export async function assetAlreadyInTopology(assetId: number, companyId: number): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ id: number }>>`
    SELECT id FROM it_topology_node WHERE id_asset = ${assetId} AND id_company = ${companyId}
  `;
  return rows.length > 0;
}

export async function createTopologyNode(companyId: number, assetId: number, parentId: number | null, user: string): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO it_topology_node (id_company, id_asset, parent_id, created_at, created_by)
    VALUES (${companyId}, ${assetId}, ${parentId}, SYSUTCDATETIME(), ${user})
  `;
}

/** Removes a node and every node connected below it. Returns how many were removed. */
export async function deleteTopologyBranch(nodeId: number, companyId: number): Promise<number> {
  return prisma.$executeRaw`
    WITH branch AS (
      SELECT id FROM it_topology_node WHERE id = ${nodeId} AND id_company = ${companyId}
      UNION ALL
      SELECT c.id FROM it_topology_node c JOIN branch b ON c.parent_id = b.id
    )
    DELETE FROM it_topology_node WHERE id IN (SELECT id FROM branch)
  `;
}
