import { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';
import { cleanLabel } from './aggregate';
import { isExcludedCompany } from './constants';
import {
  APP_ICONS,
  formatPorts,
  parsePorts,
  splitList,
  type AppEnvironment,
  type AppServer,
  type InHouseApp,
  type InHouseAppInput,
} from './inHouseApps';

/** Tables it_in_house_app and it_in_house_app_server (prisma/manual/2026-12-23-it-dashboard-in-house-apps.sql). */

type Row = {
  id: number;
  companyId: number | null;
  company: string | null;
  name: string;
  description: string | null;
  icon: string | null;
  logo: string | null;
  url: string | null;
  repository: string | null;
  branches: string | null;
  languages: string | null;
  dependencies: string | null;
  updatedAt: Date | null;
  updatedBy: string | null;
};
type ServerRow = { id: number; appId: number; environment: string; name: string; host: string; ports: string | null };

const toServer = (r: ServerRow): AppServer => ({
  id: Number(r.id),
  environment: r.environment as AppEnvironment,
  name: r.name,
  host: r.host,
  ports: parsePorts(r.ports ?? '') ?? [],
});

const toApp = (r: Row, servers: ServerRow[]): InHouseApp => ({
  id: Number(r.id),
  companyId: r.companyId == null ? null : Number(r.companyId),
  company: r.companyId == null ? '' : cleanLabel(r.company, `Empresa ${r.companyId}`),
  name: r.name,
  description: r.description ?? '',
  icon: APP_ICONS.find((i) => i.value === r.icon)?.value ?? 'app',
  logo: r.logo ?? '',
  url: r.url ?? '',
  repository: r.repository ?? '',
  branches: splitList(r.branches),
  languages: splitList(r.languages),
  dependencies: splitList(r.dependencies),
  servers: servers.filter((s) => Number(s.appId) === Number(r.id)).map(toServer),
  updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
  updatedBy: r.updatedBy,
});

const SELECT_APP = Prisma.sql`
  SELECT a.id, a.id_company AS companyId, c.company, a.name, a.description, a.icon, a.logo, a.url, a.repository,
         a.branches, a.languages, a.dependencies, a.updated_at AS updatedAt, a.updated_by AS updatedBy
  FROM it_in_house_app a
  LEFT JOIN company c ON c.id_company = a.id_company`;
const SELECT_SERVER = Prisma.sql`
  SELECT id, id_app AS appId, environment, server_name AS name, host, ports FROM it_in_house_app_server`;

/** Applications of a company plus those of the whole group; all of them without company. */
export async function loadInHouseApps(companyId: number | null): Promise<InHouseApp[]> {
  const where = companyId == null ? Prisma.empty : Prisma.sql`WHERE a.id_company IS NULL OR a.id_company = ${companyId}`;
  const [rows, servers] = await Promise.all([
    prisma.$queryRaw<Row[]>(Prisma.sql`${SELECT_APP} ${where} ORDER BY a.name`),
    prisma.$queryRaw<ServerRow[]>(Prisma.sql`${SELECT_SERVER} ORDER BY environment, id`),
  ]);
  return rows.filter((r) => !isExcludedCompany(r.company)).map((r) => toApp(r, servers));
}

export async function loadInHouseAppById(id: number): Promise<InHouseApp | null> {
  const [rows, servers] = await Promise.all([
    prisma.$queryRaw<Row[]>(Prisma.sql`${SELECT_APP} WHERE a.id = ${id}`),
    prisma.$queryRaw<ServerRow[]>(Prisma.sql`${SELECT_SERVER} WHERE id_app = ${id} ORDER BY environment, id`),
  ]);
  return rows[0] ? toApp(rows[0], servers) : null;
}

const orNull = (v: string) => (v ? v : null);
/** Company as text + TRY_CONVERT, so an empty one is stored as NULL. */
const sqlCompany = (id: number | null) => Prisma.sql`TRY_CONVERT(int, NULLIF(${id == null ? '' : String(id)}, N''))`;

async function insertServers(tx: Prisma.TransactionClient, appId: number, v: InHouseAppInput) {
  for (const s of v.servers) {
    await tx.$executeRaw`
      INSERT INTO it_in_house_app_server (id_app, environment, server_name, host, ports)
      VALUES (${appId}, ${s.environment}, ${s.name}, ${s.host}, ${orNull(formatPorts(s.ports))})`;
  }
}

export async function createInHouseApp(v: InHouseAppInput, user: string): Promise<InHouseApp | null> {
  const id = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: number }>>`
      INSERT INTO it_in_house_app
        (id_company, name, description, icon, logo, url, repository, branches, languages, dependencies,
         created_at, created_by, updated_at, updated_by)
      OUTPUT INSERTED.id
      VALUES (${sqlCompany(v.companyId)}, ${v.name}, ${orNull(v.description)}, ${v.icon}, ${orNull(v.logo)}, ${orNull(v.url)},
              ${orNull(v.repository)}, ${orNull(v.branches.join(','))}, ${orNull(v.languages.join(','))},
              ${orNull(v.dependencies.join(','))}, SYSUTCDATETIME(), ${user}, SYSUTCDATETIME(), ${user})`;
    const appId = Number(rows[0].id);
    await insertServers(tx, appId, v);
    return appId;
  });
  return loadInHouseAppById(id);
}

export async function updateInHouseApp(id: number, v: InHouseAppInput, user: string): Promise<InHouseApp | null> {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      UPDATE it_in_house_app SET
        id_company = ${sqlCompany(v.companyId)}, name = ${v.name}, description = ${orNull(v.description)}, icon = ${v.icon},
        logo = ${orNull(v.logo)}, url = ${orNull(v.url)}, repository = ${orNull(v.repository)},
        branches = ${orNull(v.branches.join(','))}, languages = ${orNull(v.languages.join(','))},
        dependencies = ${orNull(v.dependencies.join(','))}, updated_at = SYSUTCDATETIME(), updated_by = ${user}
      WHERE id = ${id}`;
    await tx.$executeRaw`DELETE FROM it_in_house_app_server WHERE id_app = ${id}`;
    await insertServers(tx, id, v);
  });
  return loadInHouseAppById(id);
}

/** The servers go with it (ON DELETE CASCADE). */
export async function deleteInHouseApp(id: number): Promise<boolean> {
  return (await prisma.$executeRaw`DELETE FROM it_in_house_app WHERE id = ${id}`) > 0;
}
