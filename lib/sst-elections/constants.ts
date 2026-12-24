/**
 * SST COMMITTEE ELECTIONS (2026-12-22, pilot in testing): election of the workers' representatives to
 * the COPASST and to the Workplace Coexistence Committee of each company of the group.
 * Flow: SST creates the election and loads the list of enabled voters; optionally opens the nominations
 * (each enabled worker stands for election or nominates a colleague, once; SST reviews and turns them into
 * candidates); then opens the vote and shares the public link (/elecciones/<code>, the same for both
 * stages); each enabled worker votes once (secret ballot); SST closes it and gets the count: the most
 * voted are principals, the next ones alternates.
 */

/** Hub subprocess that gives access to the internal screen (process «Talento Humano»). */
export const SST_ELECTIONS_URL = '/process/sst-elections';

export type CommitteeKey = 'copasst' | 'coexistence';

export const COMMITTEES: Record<CommitteeKey, { label: string; short: string; description: string }> = {
  copasst: {
    label: 'Comité Paritario de Seguridad y Salud en el Trabajo (COPASST)',
    short: 'COPASST',
    description: 'Promueve y vigila las normas de seguridad y salud en el trabajo.',
  },
  coexistence: {
    label: 'Comité de Convivencia Laboral',
    short: 'Comité de Convivencia',
    description: 'Previene el acoso laboral y ayuda a resolver los conflictos entre compañeros.',
  },
};

export function isCommitteeKey(value: unknown): value is CommitteeKey {
  return value === 'copasst' || value === 'coexistence';
}

export type ElectionStatus = 'draft' | 'nominations' | 'open' | 'closed';

export const ELECTION_STATUS: Record<ElectionStatus, { label: string; tone: 'idle' | 'ok' | 'info' }> = {
  draft: { label: 'En preparación', tone: 'idle' },
  nominations: { label: 'Postulaciones abiertas', tone: 'info' },
  open: { label: 'Votación abierta', tone: 'ok' },
  closed: { label: 'Cerrada', tone: 'info' },
};

export function isElectionStatus(value: unknown): value is ElectionStatus {
  return value === 'draft' || value === 'nominations' || value === 'open' || value === 'closed';
}

export const MAX_SEATS = 4;
export const MAX_CANDIDATES = 40;
export const MAX_VOTERS_PER_LOAD = 5_000;
export const MAX_TITLE_CHARS = 150;
export const MAX_TEXT_CHARS = 1_000;
export const MAX_PHOTO_BYTES = 400 * 1024;
/** Stages in which SST can still change the candidates. */
export const CANDIDATE_EDIT_STATUSES: readonly ElectionStatus[] = ['draft', 'nominations'];

/** Who is nominated: the person who fills the form, or a colleague they propose. */
export type NominationKind = 'self' | 'other';

/** SST review of a nomination: pending, turned into a candidate, or discarded. */
export type NominationReview = 'pending' | 'accepted' | 'rejected';

/** Minutes the voter has to choose after identifying (signed ballot token). */
export const BALLOT_TOKEN_TTL_MS = 15 * 60_000;
