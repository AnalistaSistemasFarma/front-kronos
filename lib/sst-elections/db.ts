import { randomBytes, randomInt } from 'node:crypto';
import type sqlTypes from 'mssql';
import { sql } from '../mssqlPool';
import type { CommitteeKey, ElectionStatus, NominationKind, NominationReview } from './constants';
import type { VoterRow } from './voters';

/**
 * SQL of the SST committee elections (tables of prisma/manual/2026-12-22-sst-committee-elections-*.sql).
 * Always parameterized. Ballots are only counted, never read one by one.
 */

type Pool = sqlTypes.ConnectionPool;

export class ElectionsUnavailableError extends Error {
  constructor(message = 'El módulo de elecciones aún no está instalado en esta base.') {
    super(message);
  }
}

/** The nominations stage needs its own script (prisma/manual/2026-12-22-sst-election-nominations-*.sql). */
const NOMINATIONS_MISSING = 'Las postulaciones aún no están instaladas en esta base. TI debe correr el script de postulaciones.';

function isMissingObject(err: unknown): boolean {
  const n = (err as { number?: number } | null)?.number;
  return n === 208 || n === 207;
}

async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (isMissingObject(err)) throw new ElectionsUnavailableError();
    throw err;
  }
}

const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Public code of the link /elecciones/<code>: 10 characters without look-alikes (0/o, 1/l/i). */
export function newPublicCode(): string {
  const bytes = randomBytes(10);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

/** Receipt given to the voter: proves participation, says nothing about the vote. */
export function newReceiptCode(): string {
  return Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('').toUpperCase();
}

export type ElectionRow = {
  id: number;
  companyId: number;
  company: string;
  committee: CommitteeKey;
  title: string;
  description: string | null;
  periodLabel: string | null;
  seats: number;
  publicCode: string;
  status: ElectionStatus;
  opensAt: string | null;
  closesAt: string | null;
  createdAt: string;
  openedAt: string | null;
  closedAt: string | null;
  candidates: number;
  voters: number;
  voted: number;
};

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);

const ELECTION_SELECT = `
  SELECT e.id, e.id_company, LTRIM(RTRIM(c.company)) AS company, e.committee_key, e.title, e.description, e.period_label,
         e.seats, e.public_code, e.status, e.opens_at, e.closes_at, e.created_at, e.opened_at, e.closed_at,
         (SELECT COUNT(*) FROM sst_election_candidate x WHERE x.id_election = e.id) AS candidates,
         (SELECT COUNT(*) FROM sst_election_voter v WHERE v.id_election = e.id) AS voters,
         (SELECT COUNT(*) FROM sst_election_voter v WHERE v.id_election = e.id AND v.voted_at IS NOT NULL) AS voted
  FROM sst_election e
  INNER JOIN company c ON c.id_company = e.id_company`;

type RawElection = {
  id: number;
  id_company: number;
  company: string;
  committee_key: CommitteeKey;
  title: string;
  description: string | null;
  period_label: string | null;
  seats: number;
  public_code: string;
  status: ElectionStatus;
  opens_at: Date | null;
  closes_at: Date | null;
  created_at: Date;
  opened_at: Date | null;
  closed_at: Date | null;
  candidates: number;
  voters: number;
  voted: number;
};

function mapElection(r: RawElection): ElectionRow {
  return {
    id: r.id,
    companyId: r.id_company,
    company: r.company,
    committee: r.committee_key,
    title: r.title,
    description: r.description,
    periodLabel: r.period_label,
    seats: r.seats,
    publicCode: r.public_code,
    status: r.status,
    opensAt: iso(r.opens_at),
    closesAt: iso(r.closes_at),
    createdAt: iso(r.created_at) ?? '',
    openedAt: iso(r.opened_at),
    closedAt: iso(r.closed_at),
    candidates: r.candidates,
    voters: r.voters,
    voted: r.voted,
  };
}

export async function listElections(pool: Pool, companyIds: number[]): Promise<ElectionRow[]> {
  if (companyIds.length === 0) return [];
  return guard(async () => {
    const r = await pool
      .request()
      .input('ids', sql.NVarChar(sql.MAX), JSON.stringify(companyIds))
      .query<RawElection>(`${ELECTION_SELECT}
        WHERE e.id_company IN (SELECT CAST([value] AS INT) FROM OPENJSON(@ids))
        ORDER BY CASE e.status WHEN 'open' THEN 0 WHEN 'nominations' THEN 1 WHEN 'draft' THEN 2 ELSE 3 END, e.created_at DESC`);
    return r.recordset.map(mapElection);
  });
}

export async function getElection(pool: Pool, id: number): Promise<ElectionRow | null> {
  return guard(async () => {
    const r = await pool.request().input('id', sql.Int, id).query<RawElection>(`${ELECTION_SELECT} WHERE e.id = @id`);
    return r.recordset[0] ? mapElection(r.recordset[0]) : null;
  });
}

export async function getElectionByCode(pool: Pool, code: string): Promise<ElectionRow | null> {
  return guard(async () => {
    const r = await pool.request().input('code', sql.NVarChar(20), code).query<RawElection>(`${ELECTION_SELECT} WHERE e.public_code = @code`);
    return r.recordset[0] ? mapElection(r.recordset[0]) : null;
  });
}

export type ElectionInput = {
  companyId: number;
  committee: CommitteeKey;
  title: string;
  description: string | null;
  periodLabel: string | null;
  seats: number;
  opensAt: Date | null;
  closesAt: Date | null;
};

export async function createElection(pool: Pool, input: ElectionInput, createdBy: string): Promise<number> {
  return guard(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await pool
          .request()
          .input('company', sql.Int, input.companyId)
          .input('committee', sql.NVarChar(20), input.committee)
          .input('title', sql.NVarChar(150), input.title)
          .input('description', sql.NVarChar(1000), input.description)
          .input('period', sql.NVarChar(60), input.periodLabel)
          .input('seats', sql.TinyInt, input.seats)
          .input('code', sql.NVarChar(20), newPublicCode())
          .input('opens', sql.DateTime2, input.opensAt)
          .input('closes', sql.DateTime2, input.closesAt)
          .input('by', sql.NVarChar(1000), createdBy)
          .query<{ id: number }>(`
            INSERT INTO sst_election (id_company, committee_key, title, description, period_label, seats, public_code, opens_at, closes_at, created_by)
            OUTPUT INSERTED.id
            VALUES (@company, @committee, @title, @description, @period, @seats, @code, @opens, @closes, @by)`);
        return r.recordset[0].id;
      } catch (err) {
        // Unique public code collision (2627/2601): try another code.
        const n = (err as { number?: number } | null)?.number;
        if ((n === 2627 || n === 2601) && attempt < 2) continue;
        throw err;
      }
    }
    throw new Error('No se pudo generar el código de la elección.');
  });
}

/** Updates the data of an election. Committee and seats only before the vote opens. */
export async function updateElection(pool: Pool, id: number, input: Omit<ElectionInput, 'companyId'>): Promise<boolean> {
  return guard(async () => {
    const r = await pool
      .request()
      .input('id', sql.Int, id)
      .input('committee', sql.NVarChar(20), input.committee)
      .input('title', sql.NVarChar(150), input.title)
      .input('description', sql.NVarChar(1000), input.description)
      .input('period', sql.NVarChar(60), input.periodLabel)
      .input('seats', sql.TinyInt, input.seats)
      .input('opens', sql.DateTime2, input.opensAt)
      .input('closes', sql.DateTime2, input.closesAt)
      .query(`
        UPDATE sst_election SET
          committee_key = CASE WHEN status IN ('draft', 'nominations') THEN @committee ELSE committee_key END,
          seats = CASE WHEN status IN ('draft', 'nominations') THEN @seats ELSE seats END,
          title = @title, description = @description, period_label = @period,
          opens_at = @opens, closes_at = @closes, updated_at = SYSUTCDATETIME()
        WHERE id = @id AND status <> 'closed'`);
    return r.rowsAffected[0] === 1;
  });
}

const STATUS_MOVES: Record<'nominations' | 'open' | 'closed', string> = {
  // draft → nominations: workers identify against the list, so it must be loaded.
  nominations: `UPDATE e SET status = 'nominations', updated_at = SYSUTCDATETIME()
    FROM sst_election e
    WHERE e.id = @id AND e.status = 'draft'
      AND EXISTS (SELECT 1 FROM sst_election_voter v WHERE v.id_election = e.id)`,
  // draft or nominations → open: needs candidates and voters.
  open: `UPDATE e SET status = 'open', opened_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME()
    FROM sst_election e
    WHERE e.id = @id AND e.status IN ('draft', 'nominations')
      AND EXISTS (SELECT 1 FROM sst_election_candidate c WHERE c.id_election = e.id)
      AND EXISTS (SELECT 1 FROM sst_election_voter v WHERE v.id_election = e.id)`,
  closed: `UPDATE sst_election SET status = 'closed', closed_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME()
    WHERE id = @id AND status = 'open'`,
};

/**
 * draft → nominations (needs voters), draft/nominations → open (needs candidates and voters) and
 * open → closed. Returns false when the move is not allowed.
 */
export async function changeStatus(pool: Pool, id: number, to: 'nominations' | 'open' | 'closed'): Promise<boolean> {
  return guard(async () => {
    try {
      const r = await pool.request().input('id', sql.Int, id).query(STATUS_MOVES[to]);
      return r.rowsAffected[0] === 1;
    } catch (err) {
      // CHECK constraint still without 'nominations': the nominations script was not run.
      if ((err as { number?: number } | null)?.number === 547 && to === 'nominations') throw new ElectionsUnavailableError(NOMINATIONS_MISSING);
      throw err;
    }
  });
}

/** Deletes an election still being prepared (no ballots can exist yet). */
export async function deleteDraftElection(pool: Pool, id: number): Promise<boolean> {
  return guard(async () => {
    const tx = pool.transaction();
    await tx.begin();
    try {
      const st = await tx.request().input('id', sql.Int, id).query<{ status: string }>(`SELECT status FROM sst_election WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
      if (st.recordset[0]?.status !== 'draft') {
        await tx.rollback();
        return false;
      }
      await tx.request().input('id', sql.Int, id).query(`
        IF OBJECT_ID(N'dbo.sst_election_nomination', N'U') IS NOT NULL
          DELETE FROM sst_election_nomination WHERE id_election = @id;
        DELETE FROM sst_election_voter WHERE id_election = @id;
        DELETE FROM sst_election_candidate WHERE id_election = @id;
        DELETE FROM sst_election WHERE id = @id;`);
      await tx.commit();
      return true;
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      throw err;
    }
  });
}

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

export type CandidateRow = {
  id: number;
  fullName: string;
  area: string | null;
  position: string | null;
  proposal: string | null;
  hasPhoto: boolean;
  photoVersion: string;
  order: number;
};

export type CandidateInput = { fullName: string; area: string | null; position: string | null; proposal: string | null };

export async function listCandidates(pool: Pool, electionId: number): Promise<CandidateRow[]> {
  return guard(async () => {
    const r = await pool.request().input('id', sql.Int, electionId).query<{
      id: number;
      full_name: string;
      area: string | null;
      position: string | null;
      proposal: string | null;
      has_photo: number;
      photo_len: number | null;
      display_order: number;
    }>(`
      SELECT id, full_name, area, position, proposal,
             CASE WHEN photo IS NULL THEN 0 ELSE 1 END AS has_photo, DATALENGTH(photo) AS photo_len, display_order
      FROM sst_election_candidate WHERE id_election = @id
      ORDER BY display_order, full_name`);
    return r.recordset.map((c) => ({
      id: c.id,
      fullName: c.full_name,
      area: c.area,
      position: c.position,
      proposal: c.proposal,
      hasPhoto: c.has_photo === 1,
      photoVersion: String(c.photo_len ?? 0),
      order: c.display_order,
    }));
  });
}

/** Adds a candidate before the vote opens. null when the vote is already open or closed. */
export async function addCandidate(pool: Pool, electionId: number, input: CandidateInput, photo: { bytes: Buffer; type: string } | null): Promise<number | null> {
  return guard(async () => {
    const r = await pool
      .request()
      .input('id', sql.Int, electionId)
      .input('name', sql.NVarChar(150), input.fullName)
      .input('area', sql.NVarChar(120), input.area)
      .input('position', sql.NVarChar(120), input.position)
      .input('proposal', sql.NVarChar(1000), input.proposal)
      .input('photo', sql.VarBinary(sql.MAX), photo?.bytes ?? null)
      .input('photoType', sql.NVarChar(20), photo?.type ?? null)
      .query<{ id: number }>(`
        INSERT INTO sst_election_candidate (id_election, full_name, area, position, proposal, photo, photo_type, display_order)
        OUTPUT INSERTED.id
        SELECT @id, @name, @area, @position, @proposal, @photo, @photoType,
               ISNULL((SELECT MAX(display_order) FROM sst_election_candidate WHERE id_election = @id), 0) + 1
        WHERE EXISTS (SELECT 1 FROM sst_election WHERE id = @id AND status IN ('draft', 'nominations'))`);
    return r.recordset[0]?.id ?? null;
  });
}

/** Updates a candidate before the vote opens. photo: undefined keeps it, null removes it. */
export async function updateCandidate(
  pool: Pool,
  electionId: number,
  candidateId: number,
  input: CandidateInput,
  photo: { bytes: Buffer; type: string } | null | undefined
): Promise<boolean> {
  return guard(async () => {
    const r = await pool
      .request()
      .input('id', sql.Int, electionId)
      .input('cid', sql.Int, candidateId)
      .input('name', sql.NVarChar(150), input.fullName)
      .input('area', sql.NVarChar(120), input.area)
      .input('position', sql.NVarChar(120), input.position)
      .input('proposal', sql.NVarChar(1000), input.proposal)
      .input('keepPhoto', sql.Bit, photo === undefined ? 1 : 0)
      .input('photo', sql.VarBinary(sql.MAX), photo?.bytes ?? null)
      .input('photoType', sql.NVarChar(20), photo?.type ?? null)
      .query(`
        UPDATE c SET full_name = @name, area = @area, position = @position, proposal = @proposal,
          photo = CASE WHEN @keepPhoto = 1 THEN c.photo ELSE @photo END,
          photo_type = CASE WHEN @keepPhoto = 1 THEN c.photo_type ELSE @photoType END
        FROM sst_election_candidate c
        INNER JOIN sst_election e ON e.id = c.id_election
        WHERE c.id = @cid AND c.id_election = @id AND e.status IN ('draft', 'nominations')`);
    return r.rowsAffected[0] === 1;
  });
}

export async function deleteCandidate(pool: Pool, electionId: number, candidateId: number): Promise<boolean> {
  return guard(async () => {
    const r = await pool
      .request()
      .input('id', sql.Int, electionId)
      .input('cid', sql.Int, candidateId)
      .query(`
        DELETE c FROM sst_election_candidate c
        INNER JOIN sst_election e ON e.id = c.id_election
        WHERE c.id = @cid AND c.id_election = @id AND e.status IN ('draft', 'nominations')`);
    return r.rowsAffected[0] === 1;
  });
}

/** Photo of a candidate of the election with this public code (the public page shows it). */
export async function candidatePhoto(pool: Pool, code: string, candidateId: number): Promise<{ bytes: Buffer; type: string } | null> {
  return guard(async () => {
    const r = await pool
      .request()
      .input('code', sql.NVarChar(20), code)
      .input('cid', sql.Int, candidateId)
      .query<{ photo: Buffer | null; photo_type: string | null }>(`
        SELECT c.photo, c.photo_type
        FROM sst_election_candidate c
        INNER JOIN sst_election e ON e.id = c.id_election
        WHERE e.public_code = @code AND c.id = @cid`);
    const row = r.recordset[0];
    return row?.photo && row.photo_type ? { bytes: row.photo, type: row.photo_type } : null;
  });
}

/** Photo for the internal screen (by election id). */
export async function candidatePhotoById(pool: Pool, electionId: number, candidateId: number): Promise<{ bytes: Buffer; type: string } | null> {
  return guard(async () => {
    const r = await pool
      .request()
      .input('id', sql.Int, electionId)
      .input('cid', sql.Int, candidateId)
      .query<{ photo: Buffer | null; photo_type: string | null }>(`
        SELECT photo, photo_type FROM sst_election_candidate WHERE id_election = @id AND id = @cid`);
    const row = r.recordset[0];
    return row?.photo && row.photo_type ? { bytes: row.photo, type: row.photo_type } : null;
  });
}

// ---------------------------------------------------------------------------
// Voters
// ---------------------------------------------------------------------------

export type VoterListRow = { id: number; document: string; fullName: string; email: string | null; area: string | null; votedAt: string | null };

export async function listVoters(
  pool: Pool,
  electionId: number,
  opts: { search: string; filter: 'all' | 'voted' | 'pending'; page: number; pageSize: number }
): Promise<{ rows: VoterListRow[]; total: number }> {
  return guard(async () => {
    const r = await pool
      .request()
      .input('id', sql.Int, electionId)
      .input('q', sql.NVarChar(160), opts.search ? `%${opts.search.replace(/[%_[\]]/g, '')}%` : null)
      .input('filter', sql.NVarChar(10), opts.filter)
      .input('offset', sql.Int, (opts.page - 1) * opts.pageSize)
      .input('size', sql.Int, opts.pageSize)
      .query<{ id: number; document: string; full_name: string; email: string | null; area: string | null; voted_at: Date | null; total: number }>(`
        SELECT id, document, full_name, email, area, voted_at, COUNT(*) OVER () AS total
        FROM sst_election_voter
        WHERE id_election = @id
          AND (@q IS NULL OR full_name LIKE @q OR document LIKE @q OR area LIKE @q)
          AND (@filter = 'all' OR (@filter = 'voted' AND voted_at IS NOT NULL) OR (@filter = 'pending' AND voted_at IS NULL))
        ORDER BY full_name
        OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY`);
    return {
      total: r.recordset[0]?.total ?? 0,
      rows: r.recordset.map((v) => ({ id: v.id, document: v.document, fullName: v.full_name, email: v.email, area: v.area, votedAt: iso(v.voted_at) })),
    };
  });
}

/** Adds voters (any stage but closed); documents already in the list are skipped. */
export async function addVoters(pool: Pool, electionId: number, rows: VoterRow[]): Promise<{ added: number; skipped: number } | null> {
  return guard(async () => {
    const r = await pool
      .request()
      .input('id', sql.Int, electionId)
      .input('rows', sql.NVarChar(sql.MAX), JSON.stringify(rows))
      .query<{ added: number }>(`
        IF NOT EXISTS (SELECT 1 FROM sst_election WHERE id = @id AND status IN ('draft', 'nominations', 'open'))
        BEGIN
          SELECT CAST(-1 AS INT) AS added;
          RETURN;
        END
        INSERT INTO sst_election_voter (id_election, document, full_name, email, area)
        SELECT @id, j.document, j.fullName, j.email, j.area
        FROM OPENJSON(@rows) WITH (
          document NVARCHAR(12) '$.document', fullName NVARCHAR(150) '$.fullName',
          email NVARCHAR(254) '$.email', area NVARCHAR(120) '$.area') j
        WHERE NOT EXISTS (SELECT 1 FROM sst_election_voter v WHERE v.id_election = @id AND v.document = j.document);
        SELECT CAST(@@ROWCOUNT AS INT) AS added;`);
    const added = r.recordset[0]?.added ?? 0;
    if (added < 0) return null;
    return { added, skipped: rows.length - added };
  });
}

/** Empties the voter list of an election still being prepared. */
export async function clearVoters(pool: Pool, electionId: number): Promise<number | null> {
  return guard(async () => {
    const r = await pool
      .request()
      .input('id', sql.Int, electionId)
      .query(`
        DELETE v FROM sst_election_voter v
        INNER JOIN sst_election e ON e.id = v.id_election
        WHERE v.id_election = @id AND e.status = 'draft'`);
    return r.rowsAffected[0] ?? 0;
  });
}

// ---------------------------------------------------------------------------
// Public vote
// ---------------------------------------------------------------------------

export async function findVoter(pool: Pool, electionId: number, document: string): Promise<{ id: number; fullName: string; votedAt: string | null } | null> {
  return guard(async () => {
    const r = await pool
      .request()
      .input('id', sql.Int, electionId)
      .input('doc', sql.NVarChar(12), document)
      .query<{ id: number; full_name: string; voted_at: Date | null }>(`
        SELECT id, full_name, voted_at FROM sst_election_voter WHERE id_election = @id AND document = @doc`);
    const v = r.recordset[0];
    return v ? { id: v.id, fullName: v.full_name, votedAt: iso(v.voted_at) } : null;
  });
}

export type CastResult = { ok: true; receipt: string } | { ok: false; reason: 'already' | 'closed' | 'candidate' };

/**
 * Casts ONE secret ballot: in a single transaction marks the voter as voted (only if not yet and the
 * election is open and within its dates) and stores the ballot without any link to the voter.
 */
export async function castBallot(pool: Pool, electionId: number, voterId: number, candidateId: number | null, contactEmail: string | null): Promise<CastResult> {
  return guard(async () => {
    const tx = pool.transaction();
    await tx.begin();
    try {
      const receipt = newReceiptCode();
      const mark = await tx
        .request()
        .input('id', sql.Int, electionId)
        .input('vid', sql.Int, voterId)
        .input('email', sql.NVarChar(254), contactEmail)
        .input('receipt', sql.NVarChar(12), receipt)
        .query(`
          UPDATE v SET voted_at = SYSUTCDATETIME(), contact_email = @email, receipt_code = @receipt
          FROM sst_election_voter v
          INNER JOIN sst_election e ON e.id = v.id_election
          WHERE v.id = @vid AND v.id_election = @id AND v.voted_at IS NULL
            AND e.status = 'open'
            AND (e.opens_at IS NULL OR e.opens_at <= SYSUTCDATETIME())
            AND (e.closes_at IS NULL OR e.closes_at > SYSUTCDATETIME())`);
      if (mark.rowsAffected[0] !== 1) {
        await tx.rollback();
        const st = await pool.request().input('vid', sql.Int, voterId).query<{ voted_at: Date | null }>(`SELECT voted_at FROM sst_election_voter WHERE id = @vid`);
        return { ok: false, reason: st.recordset[0]?.voted_at ? 'already' : 'closed' };
      }
      const ballot = await tx
        .request()
        .input('id', sql.Int, electionId)
        .input('cid', sql.Int, candidateId)
        .query(`
          INSERT INTO sst_election_ballot (id_election, id_candidate)
          SELECT @id, @cid
          WHERE @cid IS NULL OR EXISTS (SELECT 1 FROM sst_election_candidate WHERE id = @cid AND id_election = @id)`);
      if (ballot.rowsAffected[0] !== 1) {
        await tx.rollback();
        return { ok: false, reason: 'candidate' };
      }
      await tx.commit();
      return { ok: true, receipt };
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      throw err;
    }
  });
}

/** Votes per candidate and blank votes (closed elections only: the route checks it). */
export async function countBallots(pool: Pool, electionId: number): Promise<{ byCandidate: Map<number, number>; blank: number }> {
  return guard(async () => {
    const r = await pool
      .request()
      .input('id', sql.Int, electionId)
      .query<{ id_candidate: number | null; votes: number }>(`
        SELECT id_candidate, COUNT(*) AS votes FROM sst_election_ballot WHERE id_election = @id GROUP BY id_candidate`);
    const byCandidate = new Map<number, number>();
    let blank = 0;
    for (const row of r.recordset) {
      if (row.id_candidate == null) blank = row.votes;
      else byCandidate.set(row.id_candidate, row.votes);
    }
    return { byCandidate, blank };
  });
}

// ---------------------------------------------------------------------------
// Nominations (stage before the vote; not secret: SST reviews them)
// ---------------------------------------------------------------------------

/** Nominations need their own table: a missing one is reported with its own message. */
async function guardNominations<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await guard(run);
  } catch (err) {
    if (err instanceof ElectionsUnavailableError) throw new ElectionsUnavailableError(NOMINATIONS_MISSING);
    throw err;
  }
}

/** The nomination this voter already sent, if any (one per person and election). */
export async function findNominationOf(pool: Pool, electionId: number, voterId: number): Promise<{ kind: NominationKind; nomineeName: string; createdAt: string } | null> {
  return guardNominations(async () => {
    const r = await pool
      .request()
      .input('id', sql.Int, electionId)
      .input('vid', sql.Int, voterId)
      .query<{ kind: NominationKind; nominee_name: string; created_at: Date }>(`
        SELECT kind, nominee_name, created_at FROM sst_election_nomination WHERE id_election = @id AND id_voter = @vid`);
    const n = r.recordset[0];
    return n ? { kind: n.kind, nomineeName: n.nominee_name, createdAt: iso(n.created_at) ?? '' } : null;
  });
}

export type NominationInput =
  | { kind: 'self'; contactEmail: string | null }
  | { kind: 'other'; nomineeName: string; nomineeArea: string | null; contactEmail: string | null };

export type NominateResult = { ok: true; nomineeName: string; createdAt: string } | { ok: false; reason: 'already' | 'closed' };

/**
 * Stores ONE nomination of the voter while the nominations are open. A self nomination takes the name and
 * area from the voter list (not from what was typed).
 */
export async function createNomination(pool: Pool, electionId: number, voterId: number, input: NominationInput): Promise<NominateResult> {
  return guardNominations(async () => {
    try {
      const r = await pool
        .request()
        .input('id', sql.Int, electionId)
        .input('vid', sql.Int, voterId)
        .input('kind', sql.NVarChar(10), input.kind)
        .input('name', sql.NVarChar(150), input.kind === 'other' ? input.nomineeName : null)
        .input('area', sql.NVarChar(120), input.kind === 'other' ? input.nomineeArea : null)
        .input('email', sql.NVarChar(254), input.contactEmail)
        .query<{ nominee_name: string; created_at: Date }>(`
          INSERT INTO sst_election_nomination (id_election, id_voter, kind, nominee_name, nominee_area, nominee_voter_id, contact_email)
          OUTPUT INSERTED.nominee_name, INSERTED.created_at
          SELECT @id, v.id, @kind,
                 CASE WHEN @kind = 'self' THEN v.full_name ELSE @name END,
                 CASE WHEN @kind = 'self' THEN v.area ELSE @area END,
                 CASE WHEN @kind = 'self' THEN v.id ELSE NULL END,
                 @email
          FROM sst_election_voter v
          INNER JOIN sst_election e ON e.id = v.id_election
          WHERE v.id = @vid AND v.id_election = @id AND e.status = 'nominations'
            AND NOT EXISTS (SELECT 1 FROM sst_election_nomination n WHERE n.id_election = @id AND n.id_voter = @vid)`);
      const row = r.recordset[0];
      if (row) return { ok: true, nomineeName: row.nominee_name, createdAt: iso(row.created_at) ?? '' };
      return { ok: false, reason: (await findNominationOf(pool, electionId, voterId)) ? 'already' : 'closed' };
    } catch (err) {
      // Two submissions at the same time: the unique key keeps only one.
      const n = (err as { number?: number } | null)?.number;
      if (n === 2627 || n === 2601) return { ok: false, reason: 'already' };
      throw err;
    }
  });
}

export type NominationRow = {
  id: number;
  kind: NominationKind;
  nomineeName: string;
  nomineeArea: string | null;
  nomineeVoterId: number | null;
  contactEmail: string | null;
  review: NominationReview;
  candidateId: number | null;
  createdAt: string;
};

/** All nominations of an election (internal screen; never shows who nominated whom). */
export async function listNominations(pool: Pool, electionId: number): Promise<NominationRow[]> {
  return guardNominations(async () => {
    const r = await pool.request().input('id', sql.Int, electionId).query<{
      id: number;
      kind: NominationKind;
      nominee_name: string;
      nominee_area: string | null;
      nominee_voter_id: number | null;
      contact_email: string | null;
      review_status: NominationReview;
      id_candidate: number | null;
      created_at: Date;
    }>(`
      SELECT id, kind, nominee_name, nominee_area, nominee_voter_id, contact_email, review_status, id_candidate, created_at
      FROM sst_election_nomination WHERE id_election = @id ORDER BY created_at`);
    return r.recordset.map((n) => ({
      id: n.id,
      kind: n.kind,
      nomineeName: n.nominee_name,
      nomineeArea: n.nominee_area,
      nomineeVoterId: n.nominee_voter_id,
      contactEmail: n.contact_email,
      review: n.review_status,
      candidateId: n.id_candidate,
      createdAt: iso(n.created_at) ?? '',
    }));
  });
}

/** Names and areas of the voter list, to recognize the colleagues proposed by name (internal screen). */
export async function voterNames(pool: Pool, electionId: number): Promise<{ id: number; fullName: string; area: string | null }[]> {
  return guard(async () => {
    const r = await pool
      .request()
      .input('id', sql.Int, electionId)
      .query<{ id: number; full_name: string; area: string | null }>(`SELECT id, full_name, area FROM sst_election_voter WHERE id_election = @id`);
    return r.recordset.map((v) => ({ id: v.id, fullName: v.full_name, area: v.area }));
  });
}

/** SST review of a group of nominations (same person). accepted carries the candidate created for them. */
export async function reviewNominations(
  pool: Pool,
  electionId: number,
  ids: number[],
  review: NominationReview,
  candidateId: number | null,
  reviewedBy: string
): Promise<number> {
  if (ids.length === 0) return 0;
  return guardNominations(async () => {
    const r = await pool
      .request()
      .input('id', sql.Int, electionId)
      .input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
      .input('review', sql.NVarChar(10), review)
      .input('cid', sql.Int, candidateId)
      .input('by', sql.NVarChar(1000), reviewedBy)
      .query(`
        UPDATE n SET review_status = @review, id_candidate = @cid, reviewed_by = @by, reviewed_at = SYSUTCDATETIME()
        FROM sst_election_nomination n
        INNER JOIN sst_election e ON e.id = n.id_election
        WHERE n.id_election = @id AND e.status IN ('draft', 'nominations')
          AND n.id IN (SELECT CAST([value] AS INT) FROM OPENJSON(@ids))
          AND (@cid IS NULL OR EXISTS (SELECT 1 FROM sst_election_candidate c WHERE c.id = @cid AND c.id_election = @id))`);
    return r.rowsAffected[0] ?? 0;
  });
}
