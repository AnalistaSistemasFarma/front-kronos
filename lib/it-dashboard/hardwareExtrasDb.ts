import { prisma } from '../prisma';
import type { AssetExtraInput, PortInput, SupplyInput } from './hardwareExtras';

/**
 * Tables asset_extra, asset_supply_purchase and asset_port
 * (prisma/manual/2026-12-01-it-dashboard-hardware-extras.sql).
 */

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
const day = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : '');

export async function loadExtra(assetId: number): Promise<AssetExtraInput & { updatedAt: string | null; updatedBy: string | null }> {
  const rows = await prisma.$queryRaw<Array<{ life: number | null; warranty: number | null; updatedAt: Date | null; updatedBy: string | null }>>`
    SELECT useful_life_months AS life, warranty_months AS warranty, updated_at AS updatedAt, updated_by AS updatedBy
    FROM asset_extra WHERE id_asset = ${assetId}
  `;
  const r = rows[0];
  return {
    usefulLifeMonths: r?.life == null ? null : Number(r.life),
    warrantyMonths: r?.warranty == null ? null : Number(r.warranty),
    updatedAt: iso(r?.updatedAt ?? null),
    updatedBy: r?.updatedBy ?? null,
  };
}

export async function saveExtra(assetId: number, v: AssetExtraInput, user: string): Promise<void> {
  await prisma.$executeRaw`
    MERGE asset_extra WITH (HOLDLOCK) AS t
    USING (SELECT ${assetId} AS id_asset) AS s ON t.id_asset = s.id_asset
    WHEN MATCHED THEN UPDATE SET useful_life_months = ${v.usefulLifeMonths}, warranty_months = ${v.warrantyMonths},
      updated_at = SYSUTCDATETIME(), updated_by = ${user}
    WHEN NOT MATCHED THEN INSERT (id_asset, useful_life_months, warranty_months, updated_at, updated_by)
      VALUES (${assetId}, ${v.usefulLifeMonths}, ${v.warrantyMonths}, SYSUTCDATETIME(), ${user});
  `;
}

export interface SupplyRow extends SupplyInput {
  id: number;
  createdAt: string | null;
  createdBy: string | null;
}

export async function listSupplies(assetId: number): Promise<SupplyRow[]> {
  const rows = await prisma.$queryRaw<
    Array<{ id: number; purchaseDate: Date; item: string; reference: string | null; quantity: number; cost: number | null; provider: string | null; notes: string | null; createdAt: Date | null; createdBy: string | null }>
  >`
    SELECT id, purchase_date AS purchaseDate, item, reference, quantity, CAST(cost AS float) AS cost, provider, notes,
           created_at AS createdAt, created_by AS createdBy
    FROM asset_supply_purchase WHERE id_asset = ${assetId}
    ORDER BY purchase_date DESC, id DESC
  `;
  return rows.map((r) => ({
    id: Number(r.id),
    purchaseDate: day(r.purchaseDate),
    item: r.item,
    reference: r.reference ?? '',
    quantity: Number(r.quantity),
    cost: r.cost == null ? null : Number(r.cost),
    provider: r.provider ?? '',
    notes: r.notes ?? '',
    createdAt: iso(r.createdAt),
    createdBy: r.createdBy,
  }));
}

const orNull = (v: string) => (v ? v : null);

export async function createSupply(assetId: number, v: SupplyInput, user: string): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO asset_supply_purchase (id_asset, purchase_date, item, reference, quantity, cost, provider, notes, created_at, created_by)
    VALUES (${assetId}, CAST(${v.purchaseDate} AS date), ${v.item}, ${orNull(v.reference)}, ${v.quantity}, ${v.cost},
            ${orNull(v.provider)}, ${orNull(v.notes)}, SYSUTCDATETIME(), ${user})
  `;
}

export async function deleteSupply(assetId: number, id: number): Promise<boolean> {
  return (await prisma.$executeRaw`DELETE FROM asset_supply_purchase WHERE id = ${id} AND id_asset = ${assetId}`) > 0;
}

export interface PortRow extends PortInput {
  id: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export async function listPorts(assetId: number): Promise<PortRow[]> {
  const rows = await prisma.$queryRaw<
    Array<{ id: number; portNumber: string; connectedTo: string | null; vlan: string | null; status: string; notes: string | null; updatedAt: Date | null; updatedBy: string | null }>
  >`
    SELECT id, port_number AS portNumber, connected_to AS connectedTo, vlan, status, notes,
           updated_at AS updatedAt, updated_by AS updatedBy
    FROM asset_port WHERE id_asset = ${assetId}
    ORDER BY TRY_CAST(port_number AS int), port_number, id
  `;
  return rows.map((r) => ({
    id: Number(r.id),
    portNumber: r.portNumber,
    connectedTo: r.connectedTo ?? '',
    vlan: r.vlan ?? '',
    status: r.status,
    notes: r.notes ?? '',
    updatedAt: iso(r.updatedAt),
    updatedBy: r.updatedBy,
  }));
}

export async function createPort(assetId: number, v: PortInput, user: string): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO asset_port (id_asset, port_number, connected_to, vlan, status, notes, updated_at, updated_by)
    VALUES (${assetId}, ${v.portNumber}, ${orNull(v.connectedTo)}, ${orNull(v.vlan)}, ${v.status}, ${orNull(v.notes)}, SYSUTCDATETIME(), ${user})
  `;
}

/** Creates ports 1..count that do not exist yet (status «libre»). */
export async function generatePorts(assetId: number, count: number, user: string): Promise<void> {
  await prisma.$executeRaw`
    WITH n AS (SELECT TOP (${count}) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS value FROM sys.all_objects)
    INSERT INTO asset_port (id_asset, port_number, status, updated_at, updated_by)
    SELECT ${assetId}, CAST(n.value AS nvarchar(20)), N'libre', SYSUTCDATETIME(), ${user}
    FROM n
    WHERE NOT EXISTS (SELECT 1 FROM asset_port p WHERE p.id_asset = ${assetId} AND p.port_number = CAST(n.value AS nvarchar(20)))
  `;
}

export async function updatePort(assetId: number, id: number, v: PortInput, user: string): Promise<boolean> {
  const n = await prisma.$executeRaw`
    UPDATE asset_port SET port_number = ${v.portNumber}, connected_to = ${orNull(v.connectedTo)}, vlan = ${orNull(v.vlan)},
      status = ${v.status}, notes = ${orNull(v.notes)}, updated_at = SYSUTCDATETIME(), updated_by = ${user}
    WHERE id = ${id} AND id_asset = ${assetId}
  `;
  return n > 0;
}

/** Removes every port of a switch / DVR (button «Eliminar todos», 2026-12-01). */
export async function deleteAllPorts(assetId: number): Promise<number> {
  return prisma.$executeRaw`DELETE FROM asset_port WHERE id_asset = ${assetId}`;
}

export async function deletePort(assetId: number, id: number): Promise<boolean> {
  return (await prisma.$executeRaw`DELETE FROM asset_port WHERE id = ${id} AND id_asset = ${assetId}`) > 0;
}
