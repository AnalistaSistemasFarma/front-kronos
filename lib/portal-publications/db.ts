/**
 * PORTAL PUBLICATIONS — database access (tables portal_publication and portal_publication_review,
 * script prisma/manual/2026-12-29-portal-publications-TEST.sql). Parameterized queries only.
 */
import 'server-only';
import { sql, withMssqlPool } from '../mssqlPool';
import type { PublicationTarget, ReviewState } from './constants';

export interface Publication {
  id: number;
  company: string;
  cardCode: string;
  contract: string;
  lot: string;
  requestId: number;
  fileId: string;
  fileName: string;
  publishedBy: string;
  publishedByName: string | null;
  publishedAt: string;
  reviewState: ReviewState;
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
}

interface PublicationRow {
  id: number;
  target_company: string;
  target_card_code: string;
  contract: string;
  lot: string;
  id_request_general: number;
  file_id: string;
  file_name: string;
  published_by: string;
  published_by_name: string | null;
  published_at: Date;
  review_state: ReviewState;
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
}

const SELECT = `
  SELECT p.id, p.target_company, p.target_card_code, p.contract, p.lot, p.id_request_general,
         p.file_id, p.file_name, p.published_by, u.name AS published_by_name, p.published_at,
         p.review_state, p.review_note, p.reviewed_by, p.reviewed_at
  FROM dbo.portal_publication p
  LEFT JOIN [user] u ON u.email = p.published_by
`;

function toPublication(r: PublicationRow): Publication {
  return {
    id: r.id,
    company: r.target_company,
    cardCode: r.target_card_code,
    contract: r.contract,
    lot: r.lot,
    requestId: r.id_request_general,
    fileId: r.file_id,
    fileName: r.file_name,
    publishedBy: r.published_by,
    publishedByName: r.published_by_name,
    publishedAt: new Date(r.published_at).toISOString(),
    reviewState: r.review_state,
    reviewNote: r.review_note,
    reviewedBy: r.reviewed_by,
    reviewedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
  };
}

/** Active (not withdrawn) publications of one request. */
export async function listRequestPublications(requestId: number): Promise<Publication[]> {
  return withMssqlPool(async (pool) => {
    const rows = await pool
      .request()
      .input('requestId', sql.Int, requestId)
      .query<PublicationRow>(`${SELECT} WHERE p.id_request_general = @requestId AND p.revoked_at IS NULL ORDER BY p.contract, p.lot, p.file_name`);
    return rows.recordset.map(toPublication);
  });
}

/** Active publications of one portal third party (what the portal shows). */
export async function listTargetPublications(target: PublicationTarget): Promise<Publication[]> {
  return withMssqlPool(async (pool) => {
    const rows = await pool
      .request()
      .input('company', sql.NVarChar(40), target.company)
      .input('cardCode', sql.NVarChar(50), target.cardCode)
      .query<PublicationRow>(`${SELECT}
        WHERE p.target_company = @company AND p.target_card_code = @cardCode AND p.revoked_at IS NULL
        ORDER BY p.contract, p.lot, p.file_name`);
    return rows.recordset.map(toPublication);
  });
}

/** One active publication, only if it belongs to the third party. null = not found for it. */
export async function getTargetPublication(id: number, target: PublicationTarget): Promise<Publication | null> {
  return withMssqlPool(async (pool) => {
    const rows = await pool
      .request()
      .input('id', sql.Int, id)
      .input('company', sql.NVarChar(40), target.company)
      .input('cardCode', sql.NVarChar(50), target.cardCode)
      .query<PublicationRow>(`${SELECT}
        WHERE p.id = @id AND p.target_company = @company AND p.target_card_code = @cardCode AND p.revoked_at IS NULL`);
    return rows.recordset[0] ? toPublication(rows.recordset[0]) : null;
  });
}

/** Contracts and lots already used for a third party (suggestions in the publish dialog). */
export async function listFolders(target: PublicationTarget): Promise<{ contract: string; lot: string }[]> {
  return withMssqlPool(async (pool) => {
    const rows = await pool
      .request()
      .input('company', sql.NVarChar(40), target.company)
      .input('cardCode', sql.NVarChar(50), target.cardCode)
      .query<{ contract: string; lot: string }>(`
        SELECT DISTINCT TOP (500) contract, lot FROM dbo.portal_publication
        WHERE target_company = @company AND target_card_code = @cardCode AND revoked_at IS NULL
        ORDER BY contract, lot`);
    return rows.recordset;
  });
}

export interface PublishInput {
  target: PublicationTarget;
  requestId: number;
  contract: string;
  lot: string;
  files: { id: string; name: string }[];
  publishedBy: string;
}

/**
 * Publishes the files (one transaction). A file already published to the same third party is
 * moved to the new contract/lot instead of duplicated. Returns how many rows were written.
 */
export async function publishFiles(input: PublishInput): Promise<number> {
  return withMssqlPool(async (pool) => {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      let written = 0;
      for (const f of input.files) {
        const res = await new sql.Request(tx)
          .input('company', sql.NVarChar(40), input.target.company)
          .input('cardCode', sql.NVarChar(50), input.target.cardCode)
          .input('contract', sql.NVarChar(120), input.contract)
          .input('lot', sql.NVarChar(120), input.lot)
          .input('requestId', sql.Int, input.requestId)
          .input('fileId', sql.NVarChar(200), f.id)
          .input('fileName', sql.NVarChar(400), f.name)
          .input('by', sql.NVarChar(255), input.publishedBy).query(`
            UPDATE dbo.portal_publication
              SET contract = @contract, lot = @lot, file_name = @fileName, published_by = @by, published_at = SYSUTCDATETIME()
              WHERE target_company = @company AND target_card_code = @cardCode AND file_id = @fileId AND revoked_at IS NULL;
            IF @@ROWCOUNT = 0
              INSERT INTO dbo.portal_publication
                (target_company, target_card_code, contract, lot, id_request_general, file_id, file_name, published_by)
              VALUES (@company, @cardCode, @contract, @lot, @requestId, @fileId, @fileName, @by);`);
        written += res.rowsAffected.reduce((a, b) => a + b, 0) > 0 ? 1 : 0;
      }
      await tx.commit();
      return written;
    } catch (error) {
      await tx.rollback().catch(() => {});
      throw error;
    }
  });
}

/** Withdraws a publication of the request. Returns false if it was not active. */
export async function revokePublication(id: number, requestId: number, revokedBy: string): Promise<boolean> {
  return withMssqlPool(async (pool) => {
    const res = await pool
      .request()
      .input('id', sql.Int, id)
      .input('requestId', sql.Int, requestId)
      .input('by', sql.NVarChar(255), revokedBy).query(`
        UPDATE dbo.portal_publication SET revoked_at = SYSUTCDATETIME(), revoked_by = @by
        WHERE id = @id AND id_request_general = @requestId AND revoked_at IS NULL`);
    return (res.rowsAffected[0] ?? 0) > 0;
  });
}

/** Saves the third party's review and keeps it in the history (one transaction). */
export async function saveReview(
  id: number,
  target: PublicationTarget,
  review: { state: ReviewState; note: string | null; reviewer: string }
): Promise<boolean> {
  return withMssqlPool(async (pool) => {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const res = await new sql.Request(tx)
        .input('id', sql.Int, id)
        .input('company', sql.NVarChar(40), target.company)
        .input('cardCode', sql.NVarChar(50), target.cardCode)
        .input('state', sql.NVarChar(20), review.state)
        .input('note', sql.NVarChar(1000), review.note)
        .input('reviewer', sql.NVarChar(200), review.reviewer).query(`
          UPDATE dbo.portal_publication
            SET review_state = @state, review_note = @note, reviewed_by = @reviewer, reviewed_at = SYSUTCDATETIME()
            WHERE id = @id AND target_company = @company AND target_card_code = @cardCode AND revoked_at IS NULL;
          IF @@ROWCOUNT = 1
            INSERT INTO dbo.portal_publication_review (id_portal_publication, review_state, review_note, reviewed_by)
            VALUES (@id, @state, @note, @reviewer);`);
      const updated = (res.rowsAffected[0] ?? 0) > 0;
      await tx.commit();
      return updated;
    } catch (error) {
      await tx.rollback().catch(() => {});
      throw error;
    }
  });
}

/** True if the request belongs to the workflow (by its exact process name). */
export async function requestBelongsToProcess(requestId: number, processName: string): Promise<boolean> {
  return withMssqlPool(async (pool) => {
    const rows = await pool
      .request()
      .input('requestId', sql.Int, requestId)
      .input('processName', sql.NVarChar, processName).query(`
        SELECT TOP 1 1 AS found
        FROM process_category_request_general pcrg
        INNER JOIN process_category pc ON pc.id = pcrg.id_process_category
        WHERE pcrg.id_request_general = @requestId AND pc.process = @processName`);
    return rows.recordset.length > 0;
  });
}
