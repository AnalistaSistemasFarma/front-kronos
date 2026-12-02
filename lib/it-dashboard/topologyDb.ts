import { prisma } from '../prisma';
import { formatTypeName } from './aggregate';
import { isExcludedAssetType } from './constants';
import { channelLabel, connectionLabel } from './internet';
import { expiryState, kindLabel, licenseTypeLabel } from './software';
import { telephonyServiceLabel } from './telephony';
import {
  details,
  firstText,
  type TopologyKind,
  type TopologyNode,
  type TopologyOption,
} from './topology';

/** Table it_topology_node (prisma/manual/2026-11-29-it-dashboard-topology.sql). */

type NodeRow = { id: number; parentId: number | null; kind: TopologyKind; refId: number };

const day = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const fmtDate = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

function assetStatusColor(status: string | null): string {
  const s = (status ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  if (s === 'en uso') return 'green';
  if (s === 'stock') return 'blue';
  if (s === 'en prestamo') return 'orange';
  if (s === 'baja') return 'red';
  return 'gray';
}

/** Nodes of the company with the data of what each one points to. Dangling nodes are skipped. */
export async function loadTopology(companyId: number): Promise<TopologyNode[]> {
  const rows = await prisma.$queryRaw<NodeRow[]>`
    SELECT id, parent_id AS parentId, node_kind AS kind, ref_id AS refId
    FROM it_topology_node WHERE id_company = ${companyId} ORDER BY id
  `;
  const ids = (k: TopologyKind) => rows.filter((r) => r.kind === k).map((r) => Number(r.refId));
  const [assets, software, internet, telephony] = await Promise.all([
    loadAssets(ids('asset')),
    loadSoftware(ids('software')),
    loadInternet(ids('internet')),
    loadTelephony(ids('telephony')),
  ]);
  const maps: Record<TopologyKind, Map<number, Omit<TopologyNode, 'id' | 'parentId'>>> = {
    asset: assets,
    software,
    internet,
    telephony,
  };
  const out: TopologyNode[] = [];
  for (const r of rows) {
    const data = maps[r.kind]?.get(Number(r.refId));
    if (data) out.push({ id: Number(r.id), parentId: r.parentId == null ? null : Number(r.parentId), ...data });
  }
  return out;
}

async function loadAssets(ids: number[]) {
  const map = new Map<number, Omit<TopologyNode, 'id' | 'parentId'>>();
  if (!ids.length) return map;
  // Ids go as a JSON array (OPENJSON): tagged templates do not expand arrays.
  const list = await prisma.$queryRaw<
    Array<{ id: number; name: string | null; label: string | null; serial: string | null; model: string | null; type: string | null; subtype: string | null; status: string | null; user: string | null; site: string | null }>
  >`
    SELECT a.id, a.name, a.label, a.serial, a.model, ta.type_asset AS type, sa.subtype_asset AS subtype,
           sta.status_asset AS status, ua.username_asset AS [user], a.site
    FROM assets a
    LEFT JOIN subtype_asset sa ON sa.id = a.id_subtype_asset
    LEFT JOIN type_asset ta ON ta.id = sa.id_type_asset
    LEFT JOIN status_asset sta ON sta.id = a.id_status_asset
    LEFT JOIN user_asset ua ON ua.id = a.id_user_asset
    WHERE a.id IN (SELECT CAST(value AS int) FROM OPENJSON(${JSON.stringify(ids)}))
  `;
  for (const a of list) {
    map.set(Number(a.id), {
      kind: 'asset',
      refId: Number(a.id),
      title: firstText([a.name, a.label, a.serial], `Activo ${a.id}`),
      subtitle: formatTypeName(a.type ?? ''),
      iconKey: a.type ?? '',
      assetId: Number(a.id),
      status: (a.status ?? '').trim(),
      statusColor: assetStatusColor(a.status),
      details: details([
        ['Tipo', [formatTypeName(a.type ?? ''), a.subtype].filter(Boolean).join(' · ')],
        ['Etiqueta', a.label],
        ['Serial', a.serial],
        ['Modelo', a.model],
        ['Usuario', a.user],
        ['Sede', a.site],
      ]),
    });
  }
  return map;
}

async function loadSoftware(ids: number[]) {
  const map = new Map<number, Omit<TopologyNode, 'id' | 'parentId'>>();
  if (!ids.length) return map;
  const list = await prisma.$queryRaw<
    Array<{ id: number; kind: string; description: string; provider: string | null; expirationDate: Date | null; licenseType: string | null; licenses: number | null; assignedTo: string | null }>
  >`
    SELECT id, kind, description, provider, expiration_date AS expirationDate, license_type AS licenseType,
           licenses, assigned_to AS assignedTo
    FROM it_software WHERE id IN (SELECT CAST(value AS int) FROM OPENJSON(${JSON.stringify(ids)}))
  `;
  for (const s of list) {
    const exp = day(s.expirationDate);
    const state = expiryState(exp);
    map.set(Number(s.id), {
      kind: 'software',
      refId: Number(s.id),
      title: s.description,
      subtitle: kindLabel(s.kind) || 'Software',
      iconKey: `software:${s.kind}`,
      assetId: null,
      status: state === 'expired' ? 'Vencido' : state === 'soon' ? 'Por vencer' : state === 'ok' ? 'Vigente' : '',
      statusColor: state === 'expired' ? 'red' : state === 'soon' ? 'orange' : 'teal',
      details: details([
        ['Tipo', kindLabel(s.kind)],
        ['Proveedor', s.provider],
        ['Vence', fmtDate(exp)],
        ['Licencia', licenseTypeLabel(s.licenseType)],
        ['Licencias', s.licenses],
        ['Asignado a', s.assignedTo],
      ]),
    });
  }
  return map;
}

async function loadInternet(ids: number[]) {
  const map = new Map<number, Omit<TopologyNode, 'id' | 'parentId'>>();
  if (!ids.length) return map;
  const list = await prisma.$queryRaw<
    Array<{ id: number; label: string | null; provider: string | null; bandwidth: string | null; publicIp: string | null; gateway: string | null; channel: string | null; connection: string | null }>
  >`
    SELECT id, label, provider, bandwidth, public_ip AS publicIp, gateway, channel_type AS channel, connection_type AS connection
    FROM company_internet WHERE id IN (SELECT CAST(value AS int) FROM OPENJSON(${JSON.stringify(ids)}))
  `;
  for (const i of list) {
    map.set(Number(i.id), {
      kind: 'internet',
      refId: Number(i.id),
      title: firstText([i.label, i.provider], `Internet ${i.id}`),
      subtitle: ['Internet', i.bandwidth].filter(Boolean).join(' · '),
      iconKey: 'internet',
      assetId: null,
      status: '',
      statusColor: 'gray',
      details: details([
        ['Proveedor', i.provider],
        ['Ancho de banda', i.bandwidth],
        ['IP pública', i.publicIp],
        ['Gateway', i.gateway],
        ['Canal', channelLabel(i.channel)],
        ['Conexión', connectionLabel(i.connection)],
      ]),
    });
  }
  return map;
}

async function loadTelephony(ids: number[]) {
  const map = new Map<number, Omit<TopologyNode, 'id' | 'parentId'>>();
  if (!ids.length) return map;
  const list = await prisma.$queryRaw<
    Array<{ id: number; label: string | null; provider: string | null; serviceType: string | null; mainNumber: string | null; lines: number | null; extensions: number | null }>
  >`
    SELECT id, label, provider, service_type AS serviceType, main_number AS mainNumber, lines, extensions
    FROM company_telephony WHERE id IN (SELECT CAST(value AS int) FROM OPENJSON(${JSON.stringify(ids)}))
  `;
  for (const t of list) {
    map.set(Number(t.id), {
      kind: 'telephony',
      refId: Number(t.id),
      title: firstText([t.label, t.provider], `Telefonía ${t.id}`),
      subtitle: ['Telefonía', telephonyServiceLabel(t.serviceType)].filter(Boolean).join(' · '),
      iconKey: 'telephony',
      assetId: null,
      status: '',
      statusColor: 'gray',
      details: details([
        ['Proveedor', t.provider],
        ['Servicio', telephonyServiceLabel(t.serviceType)],
        ['Número principal', t.mainNumber],
        ['Líneas', t.lines],
        ['Extensiones', t.extensions],
      ]),
    });
  }
  return map;
}

/** Items of the company that can be added, by group (excluding the ones already in the topology). */
export async function loadTopologyOptions(companyId: number, group: 'asset' | 'software' | 'provider'): Promise<TopologyOption[]> {
  if (group === 'asset') {
    const rows = await prisma.$queryRaw<Array<{ id: number; name: string | null; label: string | null; serial: string | null; type: string | null }>>`
      SELECT a.id, a.name, a.label, a.serial, ta.type_asset AS type
      FROM assets a
      LEFT JOIN subtype_asset sa ON sa.id = a.id_subtype_asset
      LEFT JOIN type_asset ta ON ta.id = sa.id_type_asset
      WHERE a.id_company_asset = ${companyId}
        AND NOT EXISTS (SELECT 1 FROM it_topology_node n WHERE n.id_company = ${companyId} AND n.node_kind = N'asset' AND n.ref_id = a.id)
      ORDER BY ta.type_asset, a.name
    `;
    return rows.filter((a) => !isExcludedAssetType(a.type)).map((a) => ({
      kind: 'asset' as const,
      refId: Number(a.id),
      group: formatTypeName(a.type ?? 'Sin tipo'),
      label: [a.name, a.label, a.serial].map((v) => (v ?? '').trim()).filter(Boolean).join(' · ') || `Activo ${a.id}`,
    }));
  }
  if (group === 'software') {
    const rows = await prisma.$queryRaw<Array<{ id: number; kind: string; description: string; provider: string | null }>>`
      SELECT s.id, s.kind, s.description, s.provider FROM it_software s
      WHERE s.id_company = ${companyId}
        AND NOT EXISTS (SELECT 1 FROM it_topology_node n WHERE n.id_company = ${companyId} AND n.node_kind = N'software' AND n.ref_id = s.id)
      ORDER BY s.kind, s.description
    `;
    return rows.map((s) => ({
      kind: 'software' as const,
      refId: Number(s.id),
      group: kindLabel(s.kind) || 'Software',
      label: [s.description, s.provider].filter(Boolean).join(' · '),
    }));
  }
  const [internet, telephony] = await Promise.all([
    prisma.$queryRaw<Array<{ id: number; label: string | null; provider: string | null; bandwidth: string | null }>>`
      SELECT i.id, i.label, i.provider, i.bandwidth FROM company_internet i
      WHERE i.id_company = ${companyId}
        AND NOT EXISTS (SELECT 1 FROM it_topology_node n WHERE n.id_company = ${companyId} AND n.node_kind = N'internet' AND n.ref_id = i.id)
      ORDER BY i.id
    `,
    prisma.$queryRaw<Array<{ id: number; label: string | null; provider: string | null; serviceType: string | null }>>`
      SELECT t.id, t.label, t.provider, t.service_type AS serviceType FROM company_telephony t
      WHERE t.id_company = ${companyId}
        AND NOT EXISTS (SELECT 1 FROM it_topology_node n WHERE n.id_company = ${companyId} AND n.node_kind = N'telephony' AND n.ref_id = t.id)
      ORDER BY t.id
    `,
  ]);
  return [
    ...internet.map((i) => ({
      kind: 'internet' as const,
      refId: Number(i.id),
      group: 'Internet',
      label: [firstText([i.label, i.provider], `Canal ${i.id}`), i.bandwidth].filter(Boolean).join(' · '),
    })),
    ...telephony.map((t) => ({
      kind: 'telephony' as const,
      refId: Number(t.id),
      group: 'Telefonía',
      label: [firstText([t.label, t.provider], `Servicio ${t.id}`), telephonyServiceLabel(t.serviceType)].filter(Boolean).join(' · '),
    })),
  ];
}

/** True when the referenced item exists and belongs to the company. */
export async function refBelongsToCompany(kind: TopologyKind, refId: number, companyId: number): Promise<boolean> {
  const rows =
    kind === 'asset'
      ? await prisma.$queryRaw<Array<{ id: number }>>`SELECT id FROM assets WHERE id = ${refId} AND id_company_asset = ${companyId}`
      : kind === 'software'
        ? await prisma.$queryRaw<Array<{ id: number }>>`SELECT id FROM it_software WHERE id = ${refId} AND id_company = ${companyId}`
        : kind === 'internet'
          ? await prisma.$queryRaw<Array<{ id: number }>>`SELECT id FROM company_internet WHERE id = ${refId} AND id_company = ${companyId}`
          : await prisma.$queryRaw<Array<{ id: number }>>`SELECT id FROM company_telephony WHERE id = ${refId} AND id_company = ${companyId}`;
  return rows.length > 0;
}

export async function nodeInCompany(nodeId: number, companyId: number): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ id: number }>>`
    SELECT id FROM it_topology_node WHERE id = ${nodeId} AND id_company = ${companyId}
  `;
  return rows.length > 0;
}

export async function refAlreadyInTopology(kind: TopologyKind, refId: number, companyId: number): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ id: number }>>`
    SELECT id FROM it_topology_node WHERE id_company = ${companyId} AND node_kind = ${kind} AND ref_id = ${refId}
  `;
  return rows.length > 0;
}

export async function createTopologyNode(
  companyId: number,
  kind: TopologyKind,
  refId: number,
  parentId: number | null,
  user: string
): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO it_topology_node (id_company, node_kind, ref_id, parent_id, created_at, created_by)
    VALUES (${companyId}, ${kind}, ${refId}, ${parentId}, SYSUTCDATETIME(), ${user})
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
