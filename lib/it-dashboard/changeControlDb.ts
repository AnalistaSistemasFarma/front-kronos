import { Prisma } from '../../app/generated/prisma';
import { prisma } from '../prisma';
import {
  CHANGE_PROCESS_PATTERN,
  type ChangeRequestCandidate,
  type ChangeRequestLink,
  type ChangeTargetType,
} from './changeControl';

/**
 * Change control links (table it_change_request_link, see
 * prisma/manual/2026-11-29-it-dashboard-change-control.sql). The workflow of a
 * request comes from the bridge process_category_request_general and, when it
 * is missing, from requests_general.id_process_category.
 */

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);

/** Process of a request: bridge row first, legacy column second. */
const PROCESS_OF_REQUEST = Prisma.sql`
  OUTER APPLY (
    SELECT TOP 1 pc.id AS processId, pc.process AS processName
    FROM process_category pc
    WHERE pc.id = COALESCE(
      (SELECT TOP 1 b.id_process_category FROM process_category_request_general b WHERE b.id_request_general = rg.id ORDER BY b.id DESC),
      rg.id_process_category)
  ) p`;

type LinkRow = {
  linkId: number;
  requestId: number;
  consecutive: string | null;
  subject: string | null;
  process: string | null;
  company: string | null;
  statusReq: number | null;
  createdAt: Date | null;
  note: string | null;
  linkedAt: Date | null;
  linkedBy: string | null;
};

export async function loadChangeLinks(targetType: ChangeTargetType, targetId: number): Promise<ChangeRequestLink[]> {
  const rows = await prisma.$queryRaw<LinkRow[]>(Prisma.sql`
    SELECT l.id AS linkId, rg.id AS requestId, rg.consecutive, rg.subject_request AS subject,
           p.processName AS process, c.company, rg.status_req AS statusReq, rg.created_at AS createdAt,
           l.note, l.created_at AS linkedAt, l.created_by AS linkedBy
    FROM it_change_request_link l
    JOIN requests_general rg ON rg.id = l.id_request_general
    LEFT JOIN company c ON c.id_company = rg.id_company
    ${PROCESS_OF_REQUEST}
    WHERE l.target_type = ${targetType} AND l.target_id = ${targetId}
    ORDER BY rg.created_at DESC, l.id DESC
  `);
  return rows.map((r) => ({
    linkId: Number(r.linkId),
    requestId: Number(r.requestId),
    consecutive: r.consecutive,
    subject: r.subject,
    process: r.process,
    company: r.company,
    statusReq: r.statusReq == null ? null : Number(r.statusReq),
    createdAt: iso(r.createdAt),
    note: r.note ?? '',
    linkedAt: iso(r.linkedAt),
    linkedBy: r.linkedBy,
  }));
}

type CandidateRow = Omit<ChangeRequestCandidate, 'createdAt'> & { createdAt: Date | null };

/**
 * Change control requests that match the text (number, consecutive or
 * subject), newest first, not yet linked to this target.
 */
export async function searchChangeRequests(
  targetType: ChangeTargetType,
  targetId: number,
  text: string
): Promise<ChangeRequestCandidate[]> {
  const like = `%${text.replace(/[\\%_[]/g, (ch) => `\\${ch}`)}%`;
  const numeric = /^\d+$/.test(text) ? Number(text) : -1;
  const filter = text
    ? Prisma.sql`AND (rg.id = ${numeric} OR rg.consecutive LIKE ${like} ESCAPE '\\' OR rg.subject_request LIKE ${like} ESCAPE '\\')`
    : Prisma.empty;
  const rows = await prisma.$queryRaw<CandidateRow[]>(Prisma.sql`
    SELECT TOP 25 rg.id AS requestId, rg.consecutive, rg.subject_request AS subject, p.processName AS process,
           c.company, rg.status_req AS statusReq, rg.created_at AS createdAt
    FROM requests_general rg
    LEFT JOIN company c ON c.id_company = rg.id_company
    ${PROCESS_OF_REQUEST}
    WHERE p.processName LIKE ${`%${CHANGE_PROCESS_PATTERN}%`}
      ${filter}
      AND NOT EXISTS (
        SELECT 1 FROM it_change_request_link l
        WHERE l.target_type = ${targetType} AND l.target_id = ${targetId} AND l.id_request_general = rg.id)
    ORDER BY rg.created_at DESC
  `);
  return rows.map((r) => ({ ...r, requestId: Number(r.requestId), statusReq: r.statusReq == null ? null : Number(r.statusReq), createdAt: iso(r.createdAt) }));
}

/** True when the request exists and belongs to a change control workflow. */
export async function isChangeRequest(requestId: number): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ id: number }>>(Prisma.sql`
    SELECT rg.id FROM requests_general rg ${PROCESS_OF_REQUEST}
    WHERE rg.id = ${requestId} AND p.processName LIKE ${`%${CHANGE_PROCESS_PATTERN}%`}
  `);
  return rows.length > 0;
}

/** Active change control processes (for the «new request» button). */
export async function loadChangeProcesses(): Promise<Array<{ id: number; name: string }>> {
  const rows = await prisma.$queryRaw<Array<{ id: number; name: string }>>`
    SELECT id, process AS name FROM process_category
    WHERE active = 1 AND process LIKE ${`%${CHANGE_PROCESS_PATTERN}%`}
    ORDER BY process
  `;
  return rows.map((r) => ({ id: Number(r.id), name: r.name }));
}

export async function createChangeLink(
  targetType: ChangeTargetType,
  targetId: number,
  requestId: number,
  note: string,
  user: string
): Promise<void> {
  await prisma.$executeRaw`
    IF NOT EXISTS (SELECT 1 FROM it_change_request_link WHERE target_type = ${targetType} AND target_id = ${targetId} AND id_request_general = ${requestId})
      INSERT INTO it_change_request_link (target_type, target_id, id_request_general, note, created_at, created_by)
      VALUES (${targetType}, ${targetId}, ${requestId}, ${note || null}, SYSUTCDATETIME(), ${user})
  `;
}

export async function deleteChangeLink(targetType: ChangeTargetType, targetId: number, linkId: number): Promise<boolean> {
  const n = await prisma.$executeRaw`
    DELETE FROM it_change_request_link WHERE id = ${linkId} AND target_type = ${targetType} AND target_id = ${targetId}
  `;
  return n > 0;
}
