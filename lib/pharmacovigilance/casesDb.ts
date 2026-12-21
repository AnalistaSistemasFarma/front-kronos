import type sqlTypes from 'mssql';
import { sql } from '../mssqlPool';
import {
  DEFAULT_CASE_STATUS,
  type CaseEvent,
  type Channel,
  type ClassificationKey,
  type EventType,
  type Visibility,
} from './cases';
import { isVigilanceModuleKey, type VigilanceProgram } from './constants';

/**
 * Data access of pharmacovigilance case management (tables from
 * prisma/manual/2026-12-16-pharmacovigilance-cases-*.sql). When the tables are not in the
 * database yet, reads return defaults with available = false and writes throw
 * CasesUnavailableError, so the module keeps working without them.
 */

type Pool = sqlTypes.ConnectionPool;

export class CasesUnavailableError extends Error {
  constructor(message = 'La gestión de casos de farmacovigilancia aún no está instalada en este ambiente.') {
    super(message);
  }
}

/** SQL Server «invalid column name»: the database predates a column (e.g. template module_key). */
const isMissingColumn = (err: unknown) => (err as { number?: number } | null)?.number === 207;

/** SQL Server «invalid object name» (208) or «invalid column name» (207). */
export function isMissingObject(err: unknown): boolean {
  const n = (err as { number?: number } | null)?.number;
  return n === 208 || n === 207;
}

export type CaseRow = { statusKey: string; classification: ClassificationKey; updatedAt: string | null };

export async function loadCases(pool: Pool, ids: number[]): Promise<{ available: boolean; cases: Map<number, CaseRow> }> {
  const cases = new Map<number, CaseRow>();
  if (ids.length === 0) return { available: true, cases };
  try {
    const r = await pool
      .request()
      .input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
      .query<{ id_request_general: number; status_key: string; classification: ClassificationKey; updated_at: Date | null }>(`
        SELECT id_request_general, status_key, classification, updated_at
        FROM pharmacovigilance_case
        WHERE id_request_general IN (SELECT CAST([value] AS INT) FROM OPENJSON(@ids))
      `);
    for (const row of r.recordset) {
      cases.set(row.id_request_general, {
        statusKey: row.status_key,
        classification: row.classification,
        updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
      });
    }
    return { available: true, cases };
  } catch (err) {
    if (isMissingObject(err)) return { available: false, cases };
    throw err;
  }
}

type EventRow = {
  id: number;
  event_type: EventType;
  status_key: string | null;
  visibility: Visibility;
  channel: Channel;
  message: string | null;
  email_to: string | null;
  email_subject: string | null;
  created_by_name: string | null;
  created_at: Date;
};

export async function loadEvents(pool: Pool, requestId: number): Promise<{ available: boolean; events: CaseEvent[] }> {
  try {
    const r = await pool.request().input('id', sql.Int, requestId).query<EventRow>(`
      SELECT id, event_type, status_key, visibility, channel, message, email_to, email_subject, created_by_name, created_at
      FROM pharmacovigilance_case_event
      WHERE id_request_general = @id
      ORDER BY created_at, id
    `);
    return {
      available: true,
      events: r.recordset.map((e) => ({
        id: e.id,
        type: e.event_type,
        statusKey: e.status_key,
        visibility: e.visibility,
        channel: e.channel,
        message: e.message,
        emailTo: e.email_to,
        emailSubject: e.email_subject,
        createdByName: e.created_by_name,
        createdAt: new Date(e.created_at).toISOString(),
      })),
    };
  } catch (err) {
    if (isMissingObject(err)) return { available: false, events: [] };
    throw err;
  }
}

export type NewEvent = {
  requestId: number;
  type: EventType;
  statusKey?: string | null;
  classification?: ClassificationKey | null;
  visibility: Visibility;
  channel: Channel;
  message?: string | null;
  emailTo?: string | null;
  emailSubject?: string | null;
  templateId?: number | null;
  userId?: string | null;
  userName?: string | null;
};

/**
 * Stores one interaction and, when it carries a new status or classification, updates the
 * case in the same transaction (the case row is created on the first event).
 */
export async function recordEvent(pool: Pool, e: NewEvent): Promise<number> {
  const tx = new sql.Transaction(pool);
  try {
    await tx.begin();
    const upsert = new sql.Request(tx);
    upsert.input('id', sql.Int, e.requestId);
    upsert.input('status', sql.NVarChar(40), e.statusKey ?? null);
    upsert.input('classification', sql.NVarChar(20), e.classification ?? null);
    upsert.input('user', sql.NVarChar(64), e.userId ?? null);
    upsert.input('default', sql.NVarChar(40), DEFAULT_CASE_STATUS);
    await upsert.query(`
      MERGE pharmacovigilance_case WITH (HOLDLOCK) AS t
      USING (SELECT @id AS id_request_general) AS s ON t.id_request_general = s.id_request_general
      WHEN MATCHED AND (@status IS NOT NULL OR @classification IS NOT NULL) THEN
        UPDATE SET status_key = COALESCE(@status, t.status_key),
                   classification = COALESCE(@classification, t.classification),
                   updated_at = SYSUTCDATETIME(), updated_by = @user
      WHEN NOT MATCHED THEN
        INSERT (id_request_general, status_key, classification, updated_by)
        VALUES (@id, COALESCE(@status, @default), COALESCE(@classification, N'unclassified'), @user);
    `);
    const insert = new sql.Request(tx);
    insert.input('id', sql.Int, e.requestId);
    insert.input('type', sql.NVarChar(20), e.type);
    insert.input('status', sql.NVarChar(40), e.statusKey ?? null);
    insert.input('visibility', sql.NVarChar(10), e.visibility);
    insert.input('channel', sql.NVarChar(10), e.channel);
    insert.input('message', sql.NVarChar(sql.MAX), e.message ?? null);
    insert.input('emailTo', sql.NVarChar(1000), e.emailTo ?? null);
    insert.input('emailSubject', sql.NVarChar(300), e.emailSubject ?? null);
    insert.input('template', sql.Int, e.templateId ?? null);
    insert.input('user', sql.NVarChar(64), e.userId ?? null);
    insert.input('userName', sql.NVarChar(200), e.userName ?? null);
    const r = await insert.query<{ id: number }>(`
      INSERT INTO pharmacovigilance_case_event
        (id_request_general, event_type, status_key, visibility, channel, message, email_to, email_subject, id_template, created_by, created_by_name)
      OUTPUT INSERTED.id
      VALUES (@id, @type, @status, @visibility, @channel, @message, @emailTo, @emailSubject, @template, @user, @userName);
    `);
    await tx.commit();
    return r.recordset[0].id;
  } catch (err) {
    await tx.rollback().catch(() => undefined);
    if (isMissingObject(err)) throw new CasesUnavailableError();
    throw err;
  }
}

export type EmailTemplate = {
  id: number;
  companyId: number | null;
  name: string;
  subject: string;
  body: string;
  statusKey: string | null;
  active: boolean;
  displayOrder: number;
  /** Program of the template; null = both (pharmacovigilance and technovigilance). */
  program: VigilanceProgram | null;
};

type TemplateRow = {
  id: number;
  id_company: number | null;
  name: string;
  subject: string;
  body: string;
  status_key: string | null;
  active: boolean;
  display_order: number;
  module_key?: string | null;
};

const toTemplate = (t: TemplateRow): EmailTemplate => ({
  id: t.id,
  companyId: t.id_company,
  name: t.name,
  subject: t.subject,
  body: t.body,
  statusKey: t.status_key,
  active: Boolean(t.active),
  displayOrder: t.display_order,
  program: isVigilanceModuleKey(t.module_key) ? t.module_key : null,
});

const TEMPLATE_COLUMNS = 'id, id_company, name, subject, body, status_key, active, display_order';

/**
 * Templates shared by every company plus the ones of the given companies. With `program`,
 * only the templates of that program and the shared ones (module_key NULL). Databases
 * without the module_key column (before 2026-12-20-technovigilance-module) return every
 * template, as before.
 */
export async function listTemplates(
  pool: Pool,
  companyIds: number[],
  includeInactive = false,
  program: VigilanceProgram | null = null
): Promise<{ available: boolean; templates: EmailTemplate[] }> {
  const run = (withProgram: boolean) =>
    pool
      .request()
      .input('companies', sql.NVarChar(sql.MAX), JSON.stringify(companyIds))
      .input('all', sql.Bit, includeInactive ? 1 : 0)
      .input('program', sql.NVarChar(50), program)
      .query<TemplateRow>(`
        SELECT ${TEMPLATE_COLUMNS}${withProgram ? ', module_key' : ''}
        FROM pharmacovigilance_email_template
        WHERE (id_company IS NULL OR id_company IN (SELECT CAST([value] AS INT) FROM OPENJSON(@companies)))
          AND (@all = 1 OR active = 1)
          ${withProgram ? 'AND (@program IS NULL OR module_key IS NULL OR module_key = @program)' : ''}
        ORDER BY display_order, name
      `);
  try {
    const r = await run(true);
    return { available: true, templates: r.recordset.map(toTemplate) };
  } catch (err) {
    if ((err as { number?: number } | null)?.number === 207) {
      try {
        const r = await run(false);
        return { available: true, templates: r.recordset.map(toTemplate) };
      } catch (inner) {
        if (isMissingObject(inner)) return { available: false, templates: [] };
        throw inner;
      }
    }
    if (isMissingObject(err)) return { available: false, templates: [] };
    throw err;
  }
}

export async function getTemplate(pool: Pool, id: number): Promise<EmailTemplate | null> {
  // The program (module_key) is needed to check who may edit the template; older databases lack it.
  const run = (withProgram: boolean) =>
    pool.request().input('id', sql.Int, id).query<TemplateRow>(`
      SELECT ${TEMPLATE_COLUMNS}${withProgram ? ', module_key' : ''}
      FROM pharmacovigilance_email_template WHERE id = @id
    `);
  try {
    let r;
    try {
      r = await run(true);
    } catch (err) {
      if (!isMissingColumn(err)) throw err;
      r = await run(false);
    }
    return r.recordset[0] ? toTemplate(r.recordset[0]) : null;
  } catch (err) {
    if (isMissingObject(err)) throw new CasesUnavailableError();
    throw err;
  }
}

export type TemplateInput = {
  id?: number | null;
  companyId: number | null;
  name: string;
  subject: string;
  body: string;
  statusKey: string | null;
  active: boolean;
  displayOrder: number;
  userId: string | null;
  /** null = both programs. */
  program: VigilanceProgram | null;
};

export async function saveTemplate(pool: Pool, t: TemplateInput): Promise<number> {
  try {
    const req = pool
      .request()
      .input('id', sql.Int, t.id ?? null)
      .input('company', sql.Int, t.companyId)
      .input('name', sql.NVarChar(120), t.name)
      .input('subject', sql.NVarChar(300), t.subject)
      .input('body', sql.NVarChar(sql.MAX), t.body)
      .input('status', sql.NVarChar(40), t.statusKey)
      .input('active', sql.Bit, t.active ? 1 : 0)
      .input('order', sql.Int, t.displayOrder)
      .input('user', sql.NVarChar(64), t.userId)
      .input('program', sql.NVarChar(50), t.program);
    const query = (withProgram: boolean) =>
      t.id
        ? `UPDATE pharmacovigilance_email_template
             SET id_company = @company, name = @name, subject = @subject, body = @body, status_key = @status,
                 active = @active, display_order = @order${withProgram ? ', module_key = @program' : ''}, updated_by = @user, updated_at = SYSUTCDATETIME()
           OUTPUT INSERTED.id WHERE id = @id`
        : `INSERT INTO pharmacovigilance_email_template (id_company, name, subject, body, status_key, active, display_order${withProgram ? ', module_key' : ''}, updated_by)
           OUTPUT INSERTED.id VALUES (@company, @name, @subject, @body, @status, @active, @order${withProgram ? ', @program' : ''}, @user)`;
    let r;
    try {
      r = await req.query<{ id: number }>(query(true));
    } catch (err) {
      if (!isMissingColumn(err)) throw err;
      // Database without module_key (before the technovigilance script): only shared templates exist there.
      if (t.program !== null) {
        throw new CasesUnavailableError('Para plantillas de un solo programa falta correr el SQL de tecnovigilancia en esta base.');
      }
      r = await req.query<{ id: number }>(query(false));
    }
    if (!r.recordset[0]) throw new Error('Template not found');
    return r.recordset[0].id;
  } catch (err) {
    if (isMissingObject(err)) throw new CasesUnavailableError();
    throw err;
  }
}
