import { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';
import { cleanLabel } from './aggregate';
import { isExcludedCompany } from './constants';
import { vpnKey, type VpnUser, type VpnUserInput } from './vpnUsers';

/** Table it_vpn_user (prisma/manual/2026-12-23-it-dashboard-vpn-users.sql). */

export async function listVpnUsers(companyId: number | null): Promise<VpnUser[]> {
  const where = companyId == null ? Prisma.empty : Prisma.sql`WHERE v.id_company = ${companyId}`;
  const rows = await prisma.$queryRaw<Array<{ id: number; companyId: number; company: string | null; username: string; enabled: boolean | number }>>(Prisma.sql`
    SELECT v.id, v.id_company AS companyId, c.company, v.username, v.enabled
    FROM it_vpn_user v
    LEFT JOIN company c ON c.id_company = v.id_company
    ${where}
    ORDER BY v.username, c.company
  `);
  return rows
    .filter((r) => !isExcludedCompany(r.company))
    .map((r) => ({
      id: Number(r.id),
      companyId: Number(r.companyId),
      company: cleanLabel(r.company, `Empresa ${r.companyId}`),
      username: r.username,
      enabled: Boolean(r.enabled),
    }));
}

async function isDuplicate(v: VpnUserInput, exceptId: number | null): Promise<boolean> {
  const key = vpnKey(v);
  return (await listVpnUsers(v.companyId)).some((u) => u.id !== exceptId && vpnKey(u) === key);
}

const insert = (v: VpnUserInput, user: string) => prisma.$executeRaw`
  INSERT INTO it_vpn_user (username, id_company, enabled, created_at, created_by, updated_at, updated_by)
  VALUES (${v.username}, ${v.companyId}, ${v.enabled ? 1 : 0}, SYSUTCDATETIME(), ${user}, SYSUTCDATETIME(), ${user})
`;

export async function createVpnUser(v: VpnUserInput, user: string): Promise<'ok' | 'duplicate'> {
  if (await isDuplicate(v, null)) return 'duplicate';
  await insert(v, user);
  return 'ok';
}

export async function updateVpnUser(id: number, v: VpnUserInput, user: string): Promise<'ok' | 'duplicate' | 'not-found'> {
  if (await isDuplicate(v, id)) return 'duplicate';
  const n = await prisma.$executeRaw`
    UPDATE it_vpn_user SET username = ${v.username}, id_company = ${v.companyId}, enabled = ${v.enabled ? 1 : 0},
      updated_at = SYSUTCDATETIME(), updated_by = ${user}
    WHERE id = ${id}
  `;
  return n > 0 ? 'ok' : 'not-found';
}

export async function deleteVpnUser(id: number): Promise<boolean> {
  return (await prisma.$executeRaw`DELETE FROM it_vpn_user WHERE id = ${id}`) > 0;
}

/**
 * Adds the new users and updates the state of the existing ones; users that are not in the
 * file are left as they are. All or nothing, in two set-based statements.
 */
export async function importVpnUsers(rows: VpnUserInput[], user: string): Promise<{ created: number; updated: number; unchanged: number }> {
  const existing = new Map((await listVpnUsers(null)).map((u) => [vpnKey(u), u]));
  const toCreate = rows.filter((r) => !existing.has(vpnKey(r))).map((r) => ({ u: r.username, c: r.companyId, e: r.enabled ? 1 : 0 }));
  const toUpdate = rows.flatMap((r) => {
    const current = existing.get(vpnKey(r));
    return current && current.enabled !== r.enabled ? [{ id: current.id, e: r.enabled ? 1 : 0 }] : [];
  });
  await prisma.$transaction([
    prisma.$executeRaw`
      INSERT INTO it_vpn_user (username, id_company, enabled, created_at, created_by, updated_at, updated_by)
      SELECT j.u, j.c, j.e, SYSUTCDATETIME(), ${user}, SYSUTCDATETIME(), ${user}
      FROM OPENJSON(${JSON.stringify(toCreate)}) WITH (u nvarchar(200) '$.u', c int '$.c', e bit '$.e') j`,
    prisma.$executeRaw`
      UPDATE v SET enabled = j.e, updated_at = SYSUTCDATETIME(), updated_by = ${user}
      FROM it_vpn_user v
      JOIN OPENJSON(${JSON.stringify(toUpdate)}) WITH (id int '$.id', e bit '$.e') j ON j.id = v.id`,
  ]);
  return { created: toCreate.length, updated: toUpdate.length, unchanged: rows.length - toCreate.length - toUpdate.length };
}
