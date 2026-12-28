/**
 * NEXO GSS — report views and report users: data access (mssql, parameterized queries).
 *
 * Tables: prisma/manual/2026-11-30-nexo-gss-report-views-*.sql (nexo_report_view,
 * nexo_report_user, nexo_report_user_view). Rows are only deactivated (never deleted). Every change
 * is logged in api_client_audit (id_api_client NULL) inside the SAME transaction. The password
 * hash never goes to the audit log or to the screen.
 */
import 'server-only';
import { sql, withMssqlPool } from '../mssqlPool';
import type { ReportUserCreateInput, ReportUserPatch, ReportUserRow, ReportViewInput, ReportViewRow } from './rules';
import { brandText } from '../brand/config';

export interface ReportViewItem {
  id: number;
  name: string;
  company: string;
  fields: string[];
  order: string;
  active: boolean;
  /** Active Power Automate report users that have it. */
  userCount: number;
  /** SynerLink people ([user]) assigned to this view. */
  personCount: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

/** SynerLink person linked to a published report view. */
export interface ReportViewPersonItem {
  viewId: number;
  userId: string;
  name: string | null;
  email: string;
}

export interface ReportUserItem {
  id: number;
  name: string;
  company: string;
  active: boolean;
  viewIds: number[];
  createdBy: string;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

/** The 2026-11-30-nexo-gss-report-views script (or 2026-12-14 people) is missing (nexo_report_* tables). */
export function isMissingReportTablesError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /nexo_report_/i.test(message) && /invalid object name|no es válido|nombre de objeto/i.test(message);
}

export function isMissingViewPeopleTableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /nexo_report_view_person/i.test(message) && /invalid object name|no es válido|nombre de objeto/i.test(message);
}

/** Conflict shown as is (409). */
export class ReportConflictError extends Error {}

const iso = (value: Date | string | null): string | null => (value ? new Date(value).toISOString() : null);

function parseFields(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((f): f is string => typeof f === 'string') : [];
  } catch {
    return [];
  }
}

async function inTransaction<T>(fn: (tx: sql.Transaction) => Promise<T>): Promise<T> {
  return withMssqlPool(async (pool) => {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const result = await fn(tx);
      await tx.commit();
      return result;
    } catch (error) {
      try {
        await tx.rollback();
      } catch {
        /* the original error is the one that matters */
      }
      throw error;
    }
  });
}

async function writeAudit(tx: sql.Transaction, action: string, detail: unknown, actor: string): Promise<void> {
  await new sql.Request(tx)
    .input('action', sql.NVarChar(40), action)
    .input('detail', sql.NVarChar(sql.MAX), JSON.stringify(detail))
    .input('actor', sql.NVarChar(320), actor)
    .query('INSERT INTO dbo.api_client_audit (id_api_client, [action], detail, changed_by) VALUES (NULL, @action, @detail, @actor)');
}

/* ─────────────────────────────── Lists ─────────────────────────────── */

interface ViewDbRow {
  id_nexo_report_view: number;
  name: string;
  company: string;
  order_by: string;
  fields: string;
  active: boolean;
  user_count: number;
  created_by: string;
  created_at: Date;
  updated_by: string | null;
  updated_at: Date | null;
}

export async function listReportViews(): Promise<ReportViewItem[]> {
  return withMssqlPool(async (pool) => {
    const r = await pool.request().query<ViewDbRow & { person_count: number }>(`
      SELECT v.id_nexo_report_view, v.name, v.company, v.order_by, v.fields, v.active,
             v.created_by, v.created_at, v.updated_by, v.updated_at,
             (SELECT COUNT(*) FROM dbo.nexo_report_user_view uv
                INNER JOIN dbo.nexo_report_user u ON u.id_nexo_report_user = uv.id_nexo_report_user
               WHERE uv.id_nexo_report_view = v.id_nexo_report_view AND u.active = 1) AS user_count,
             (SELECT COUNT(*) FROM dbo.nexo_report_view_person p
               WHERE p.id_nexo_report_view = v.id_nexo_report_view) AS person_count
        FROM dbo.nexo_report_view v
       ORDER BY v.name
    `);
    return r.recordset.map((v) => ({
      id: v.id_nexo_report_view,
      name: v.name,
      company: v.company,
      fields: parseFields(v.fields),
      order: v.order_by,
      active: Boolean(v.active),
      userCount: v.user_count,
      personCount: Number(v.person_count) || 0,
      createdBy: v.created_by,
      createdAt: iso(v.created_at) as string,
      updatedBy: v.updated_by,
      updatedAt: iso(v.updated_at),
    }));
  });
}

export async function listReportUsers(): Promise<ReportUserItem[]> {
  return withMssqlPool(async (pool) => {
    const r = await pool.request().query<{
      id_nexo_report_user: number;
      name: string;
      company: string;
      active: boolean;
      created_by: string;
      created_at: Date;
      updated_by: string | null;
      updated_at: Date | null;
    }>(`
      SELECT id_nexo_report_user, name, company, active, created_by, created_at, updated_by, updated_at
        FROM dbo.nexo_report_user
       ORDER BY name
    `);
    const links = await pool
      .request()
      .query<{ id_nexo_report_user: number; id_nexo_report_view: number }>(
        'SELECT id_nexo_report_user, id_nexo_report_view FROM dbo.nexo_report_user_view'
      );
    const byUser = new Map<number, number[]>();
    for (const l of links.recordset) {
      const list = byUser.get(l.id_nexo_report_user) ?? [];
      list.push(l.id_nexo_report_view);
      byUser.set(l.id_nexo_report_user, list);
    }
    return r.recordset.map((u) => ({
      id: u.id_nexo_report_user,
      name: u.name,
      company: u.company,
      active: Boolean(u.active),
      viewIds: (byUser.get(u.id_nexo_report_user) ?? []).sort((a, b) => a - b),
      createdBy: u.created_by,
      createdAt: iso(u.created_at) as string,
      updatedBy: u.updated_by,
      updatedAt: iso(u.updated_at),
    }));
  });
}

/* ─────────────────────────────── Views ─────────────────────────────── */

export async function createReportView(input: ReportViewInput, actor: string): Promise<number> {
  const id = await inTransaction(async (tx) => {
    const r = await new sql.Request(tx)
      .input('name', sql.NVarChar(100), input.name)
      .input('company', sql.NVarChar(20), input.company)
      .input('order', sql.NVarChar(700), input.order)
      .input('fields', sql.NVarChar(sql.MAX), JSON.stringify(input.fields))
      .input('active', sql.Bit, input.active)
      .input('actor', sql.NVarChar(320), actor)
      .query<{ id_nexo_report_view: number }>(`
        INSERT INTO dbo.nexo_report_view (name, company, order_by, fields, active, created_by)
        OUTPUT INSERTED.id_nexo_report_view
        VALUES (@name, @company, @order, @fields, @active, @actor)
      `);
    const viewId = r.recordset[0].id_nexo_report_view;
    await writeAudit(tx, 'nexo_vista_crear', { viewId, after: input }, actor);
    return viewId;
  });
  await bridgeReportViewToCatalog(id, actor);
  return id;
}

/**
 * Edits a view. If its company changes, it is removed from the users of the old company
 * (a user only sees views of their own company). false = it does not exist.
 */
export async function updateReportView(id: number, input: ReportViewInput, actor: string): Promise<boolean> {
  return inTransaction(async (tx) => {
    const current = await new sql.Request(tx)
      .input('id', sql.Int, id)
      .query<{ name: string; company: string; order_by: string; fields: string; active: boolean }>(
        'SELECT name, company, order_by, fields, active FROM dbo.nexo_report_view WITH (UPDLOCK) WHERE id_nexo_report_view = @id'
      );
    const row = current.recordset[0];
    if (!row) return false;
    await new sql.Request(tx)
      .input('id', sql.Int, id)
      .input('name', sql.NVarChar(100), input.name)
      .input('company', sql.NVarChar(20), input.company)
      .input('order', sql.NVarChar(700), input.order)
      .input('fields', sql.NVarChar(sql.MAX), JSON.stringify(input.fields))
      .input('active', sql.Bit, input.active)
      .input('actor', sql.NVarChar(320), actor)
      .query(`
        UPDATE dbo.nexo_report_view
           SET name = @name, company = @company, order_by = @order, fields = @fields, active = @active,
               updated_by = @actor, updated_at = SYSUTCDATETIME()
         WHERE id_nexo_report_view = @id;
        DELETE uv FROM dbo.nexo_report_user_view uv
          INNER JOIN dbo.nexo_report_user u ON u.id_nexo_report_user = uv.id_nexo_report_user
         WHERE uv.id_nexo_report_view = @id AND u.company <> @company;
      `);
    const before = { name: row.name, company: row.company, order: row.order_by, fields: parseFields(row.fields), active: Boolean(row.active) };
    await writeAudit(tx, 'nexo_vista_editar', { viewId: id, before, after: input }, actor);
    return true;
  }).then(async (ok) => {
    if (ok) await bridgeReportViewToCatalog(id, actor);
    return ok;
  });
}

async function bridgeReportViewToCatalog(viewId: number, actor: string): Promise<void> {
  try {
    const { ensureReportViewCatalogSource } = await import('./catalog-bridge');
    const full = (await listReportViews()).find((v) => v.id === viewId);
    if (full) await ensureReportViewCatalogSource(full, actor);
  } catch (error) {
    console.error('[nexo-gss] catalog bridge:', error instanceof Error ? error.message : error);
  }
}

/* ─────────────────────────────── Users ─────────────────────────────── */

/** Do all the views exist and belong to the company? (locked, inside the transaction). */
async function viewsBelongToCompany(tx: sql.Transaction, viewIds: readonly number[], company: string): Promise<boolean> {
  if (viewIds.length === 0) return true;
  const request = new sql.Request(tx).input('company', sql.NVarChar(20), company);
  const params = viewIds.map((viewId, i) => {
    request.input(`v${i}`, sql.Int, viewId);
    return `@v${i}`;
  });
  const r = await request.query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM dbo.nexo_report_view WITH (HOLDLOCK) WHERE company = @company AND id_nexo_report_view IN (${params.join(', ')})`
  );
  return (r.recordset[0]?.n ?? 0) === viewIds.length;
}

async function replaceUserViews(tx: sql.Transaction, userId: number, viewIds: readonly number[]): Promise<void> {
  const request = new sql.Request(tx).input('id', sql.Int, userId);
  const rows = viewIds.map((viewId, i) => {
    request.input(`v${i}`, sql.Int, viewId);
    return `(@id, @v${i})`;
  });
  await request.query(`
    DELETE FROM dbo.nexo_report_user_view WHERE id_nexo_report_user = @id;
    ${rows.length ? `INSERT INTO dbo.nexo_report_user_view (id_nexo_report_user, id_nexo_report_view) VALUES ${rows.join(', ')};` : ''}
  `);
}

const VIEWS_OTHER_COMPANY_MESSAGE = 'Solo se pueden dar vistas de la misma empresa del usuario';

/** Creates the user with an already computed hash. Throws ReportConflictError if the name exists or the views do not match. */
export async function createReportUser(input: ReportUserCreateInput, passwordHash: string, actor: string): Promise<number> {
  return inTransaction(async (tx) => {
    const taken = await new sql.Request(tx)
      .input('name', sql.NVarChar(50), input.name)
      .query<{ n: number }>(
        'SELECT COUNT(*) AS n FROM dbo.nexo_report_user WITH (UPDLOCK, HOLDLOCK) WHERE LOWER(name) = LOWER(@name)'
      );
    if ((taken.recordset[0]?.n ?? 0) > 0) throw new ReportConflictError('Ya existe un usuario de reportes con ese nombre');
    if (!(await viewsBelongToCompany(tx, input.viewIds, input.company))) throw new ReportConflictError(VIEWS_OTHER_COMPANY_MESSAGE);
    const r = await new sql.Request(tx)
      .input('name', sql.NVarChar(50), input.name)
      .input('company', sql.NVarChar(20), input.company)
      .input('hash', sql.NVarChar(100), passwordHash)
      .input('actor', sql.NVarChar(320), actor)
      .query<{ id_nexo_report_user: number }>(`
        INSERT INTO dbo.nexo_report_user (name, company, password_hash, active, created_by)
        OUTPUT INSERTED.id_nexo_report_user
        VALUES (@name, @company, @hash, 1, @actor)
      `);
    const id = r.recordset[0].id_nexo_report_user;
    await replaceUserViews(tx, id, input.viewIds);
    await writeAudit(tx, 'nexo_usuario_crear', { userId: id, name: input.name, company: input.company, viewIds: input.viewIds }, actor);
    return id;
  });
}

/** Activates/deactivates the user or changes its views. false = it does not exist. */
export async function updateReportUser(id: number, patch: ReportUserPatch, actor: string): Promise<boolean> {
  return inTransaction(async (tx) => {
    const current = await new sql.Request(tx)
      .input('id', sql.Int, id)
      .query<{ company: string; active: boolean }>(
        'SELECT company, active FROM dbo.nexo_report_user WITH (UPDLOCK) WHERE id_nexo_report_user = @id'
      );
    const row = current.recordset[0];
    if (!row) return false;
    if (patch.viewIds) {
      if (!(await viewsBelongToCompany(tx, patch.viewIds, row.company))) throw new ReportConflictError(VIEWS_OTHER_COMPANY_MESSAGE);
      await replaceUserViews(tx, id, patch.viewIds);
    }
    await new sql.Request(tx)
      .input('id', sql.Int, id)
      .input('active', sql.Bit, patch.active ?? Boolean(row.active))
      .input('actor', sql.NVarChar(320), actor)
      .query('UPDATE dbo.nexo_report_user SET active = @active, updated_by = @actor, updated_at = SYSUTCDATETIME() WHERE id_nexo_report_user = @id');
    await writeAudit(tx, 'nexo_usuario_editar', { userId: id, before: { active: Boolean(row.active) }, after: patch }, actor);
    return true;
  });
}

/** Changes the password hash. false = it does not exist. */
export async function resetReportUserPassword(id: number, passwordHash: string, actor: string): Promise<boolean> {
  return inTransaction(async (tx) => {
    const r = await new sql.Request(tx)
      .input('id', sql.Int, id)
      .input('hash', sql.NVarChar(100), passwordHash)
      .input('actor', sql.NVarChar(320), actor)
      .query(
        'UPDATE dbo.nexo_report_user SET password_hash = @hash, updated_by = @actor, updated_at = SYSUTCDATETIME() WHERE id_nexo_report_user = @id'
      );
    if ((r.rowsAffected[0] ?? 0) === 0) return false;
    await writeAudit(tx, 'nexo_usuario_clave', { userId: id }, actor);
    return true;
  });
}

/* ─────────────────────────────── SynerLink people on a view ─────────────────────────────── */

/** All SynerLink people linked to any report view (for chips on the list). */
export async function listReportViewPeople(): Promise<ReportViewPersonItem[]> {
  return withMssqlPool(async (pool) => {
    const r = await pool.request().query<{
      id_nexo_report_view: number;
      id_user: string;
      name: string | null;
      email: string;
    }>(`
      SELECT p.id_nexo_report_view, p.id_user, u.name, u.email
        FROM dbo.nexo_report_view_person p
        INNER JOIN dbo.[user] u ON u.id = p.id_user
       ORDER BY COALESCE(NULLIF(LTRIM(RTRIM(u.name)), N''), u.email)
    `);
    return r.recordset.map((row) => ({
      viewId: row.id_nexo_report_view,
      userId: row.id_user,
      name: row.name?.trim() || null,
      email: row.email,
    }));
  });
}

async function assertActiveSynerlinkUsers(tx: sql.Transaction, userIds: readonly string[]): Promise<void> {
  if (userIds.length === 0) return;
  const request = new sql.Request(tx);
  const params = userIds.map((id, i) => {
    request.input(`u${i}`, sql.NVarChar(255), id);
    return `@u${i}`;
  });
  const r = await request.query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM dbo.[user]
      WHERE id IN (${params.join(', ')})
        AND (isActive IS NULL OR isActive = 1)`
  );
  if ((r.recordset[0]?.n ?? 0) !== userIds.length) {
    throw new ReportConflictError(brandText('Alguna persona no existe o está inactiva en SynerLink'));
  }
}

export type ReplaceReportViewPeopleResult =
  | { ok: false; reason: 'missing_view' }
  | { ok: true; viewName: string; userIds: string[]; people: ReportViewPersonItem[] };

/**
 * Replaces the SynerLink people assigned to a view. Catalog mirroring runs AFTER commit so a
 * catalog failure cannot roll back the people rows (SQL Server may doom the whole TX).
 */
export async function replaceReportViewPeople(
  viewId: number,
  userIds: readonly string[],
  actor: string
): Promise<ReplaceReportViewPeopleResult> {
  const uniqueIds = [...new Set(userIds.map((id) => id.trim()).filter(Boolean))];

  const saved = await inTransaction(async (tx) => {
    const view = await new sql.Request(tx)
      .input('id', sql.Int, viewId)
      .query<{ name: string }>(
        'SELECT name FROM dbo.nexo_report_view WITH (UPDLOCK) WHERE id_nexo_report_view = @id'
      );
    const row = view.recordset[0];
    if (!row) return null;

    await assertActiveSynerlinkUsers(tx, uniqueIds);

    await new sql.Request(tx)
      .input('id', sql.Int, viewId)
      .query('DELETE FROM dbo.nexo_report_view_person WHERE id_nexo_report_view = @id');

    if (uniqueIds.length) {
      const insert = new sql.Request(tx).input('id', sql.Int, viewId).input('actor', sql.NVarChar(320), actor);
      const values = uniqueIds.map((userId, i) => {
        insert.input(`p${i}`, sql.NVarChar(255), userId);
        return `(@id, @p${i}, @actor)`;
      });
      await insert.query(
        `INSERT INTO dbo.nexo_report_view_person (id_nexo_report_view, id_user, created_by) VALUES ${values.join(', ')}`
      );
    }

    await writeAudit(tx, 'nexo_vista_personas', { viewId, userIds: uniqueIds }, actor);
    return row.name;
  });

  if (saved === null) return { ok: false, reason: 'missing_view' };

  await bridgeReportViewToCatalog(viewId, actor);

  const people = (await listReportViewPeople()).filter((p) => p.viewId === viewId);
  return { ok: true, viewName: saved, userIds: uniqueIds, people };
}

/* ─────────────────────────────── Document for Nexo GSS ─────────────────────────────── */

/** Rows for buildReportConfigBody (active only; the rules filter again). */
export async function loadReportConfigRows(): Promise<{ views: ReportViewRow[]; users: ReportUserRow[] }> {
  return withMssqlPool(async (pool) => {
    const views = await pool
      .request()
      .query<{ name: string; company: string; order_by: string; fields: string; active: boolean }>(
        'SELECT name, company, order_by, fields, active FROM dbo.nexo_report_view WHERE active = 1'
      );
    const users = await pool
      .request()
      .query<{ id_nexo_report_user: number; name: string; company: string; password_hash: string; active: boolean }>(
        'SELECT id_nexo_report_user, name, company, password_hash, active FROM dbo.nexo_report_user WHERE active = 1'
      );
    const links = await pool.request().query<{ id_nexo_report_user: number; name: string }>(`
      SELECT uv.id_nexo_report_user, v.name
        FROM dbo.nexo_report_user_view uv
        INNER JOIN dbo.nexo_report_view v ON v.id_nexo_report_view = uv.id_nexo_report_view
       WHERE v.active = 1
    `);
    const byUser = new Map<number, string[]>();
    for (const l of links.recordset) {
      const list = byUser.get(l.id_nexo_report_user) ?? [];
      list.push(l.name);
      byUser.set(l.id_nexo_report_user, list);
    }
    return {
      views: views.recordset.map((v) => ({
        name: v.name,
        company: v.company,
        orderBy: v.order_by,
        fieldsJson: v.fields,
        active: Boolean(v.active),
      })),
      users: users.recordset.map((u) => ({
        name: u.name,
        company: u.company,
        passwordHash: u.password_hash,
        active: Boolean(u.active),
        viewNames: byUser.get(u.id_nexo_report_user) ?? [],
      })),
    };
  });
}

