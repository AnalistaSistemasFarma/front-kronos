/**
 * Project logo — data access (2026-12-03), SERVER only. Parameterized raw queries on
 * chat_project_logo (prisma/manual/2026-12-03-project-logo-*.sql). Rules in ./logo-rules.ts.
 * If the table does not exist yet (script not applied), reads behave as «no logo» so the
 * Projects module keeps working; writes report that the script is missing.
 */
import 'server-only';
import { prisma } from '../prisma';
import type { ProjectLogoType } from './logo-rules';

export function isMissingLogoTableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /chat_project_logo/i.test(message) && /invalid object name|no es válido|nombre de objeto/i.test(message);
}

export type StoredProjectLogo = { contentType: ProjectLogoType; image: Buffer; updatedAt: string };

export async function getProjectLogo(idProject: number): Promise<StoredProjectLogo | null> {
  try {
    const rows = await prisma.$queryRaw<Array<{ content_type: string; image: Buffer | Uint8Array; updated_at: Date }>>`
      SELECT content_type, image, updated_at FROM dbo.chat_project_logo WHERE id_project = ${idProject}`;
    const row = rows[0];
    if (!row) return null;
    return {
      contentType: row.content_type as ProjectLogoType,
      image: Buffer.from(row.image),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  } catch (error) {
    if (isMissingLogoTableError(error)) return null;
    throw error;
  }
}

/** Creates or replaces the logo. Returns the new version (updated_at). */
export async function saveProjectLogo(
  idProject: number,
  contentType: ProjectLogoType,
  image: Buffer,
  actor: string
): Promise<string> {
  const rows = await prisma.$queryRaw<Array<{ updated_at: Date }>>`
    MERGE dbo.chat_project_logo WITH (HOLDLOCK) AS t
    USING (SELECT ${idProject} AS id_project) AS s ON t.id_project = s.id_project
    WHEN MATCHED THEN
      UPDATE SET content_type = ${contentType}, image = ${image}, updated_by = ${actor}, updated_at = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN
      INSERT (id_project, content_type, image, updated_by) VALUES (${idProject}, ${contentType}, ${image}, ${actor})
    OUTPUT INSERTED.updated_at;`;
  return new Date(rows[0]?.updated_at ?? Date.now()).toISOString();
}

export async function deleteProjectLogo(idProject: number): Promise<void> {
  try {
    await prisma.$executeRaw`DELETE FROM dbo.chat_project_logo WHERE id_project = ${idProject}`;
  } catch (error) {
    if (isMissingLogoTableError(error)) return;
    throw error;
  }
}

/** Logo version per project (only those with a logo). Never fails the caller: on error, no logos. */
export async function projectLogoVersions(idProjects: readonly number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const ids = [...new Set(idProjects.filter((id) => Number.isInteger(id) && id > 0))];
  if (ids.length === 0) return out;
  try {
    // Use a single CSV parameter + STRING_SPLIT instead of Prisma.join, which
    // triggers P2010 in SQL Server under Turbopack when Prisma runtime splits.
    const csv = ids.join(',');
    const rows = await prisma.$queryRaw<Array<{ id_project: number; updated_at: Date }>>`
      SELECT id_project, updated_at
      FROM dbo.chat_project_logo
      WHERE id_project IN (SELECT CAST(value AS INT) FROM STRING_SPLIT(${csv}, N','))`;
    for (const r of rows) out.set(Number(r.id_project), new Date(r.updated_at).toISOString());
  } catch (error) {
    if (!isMissingLogoTableError(error)) console.error('[projects] Could not read project logos:', error);
  }
  return out;
}
