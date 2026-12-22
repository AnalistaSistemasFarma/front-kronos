/**
 * SST COMMITTEE ELECTIONS (2026-12-22, pilot in testing): election of the workers' representatives to
 * the COPASST and to the Workplace Coexistence Committee of each company of the group.
 * Flow: SST creates the election, loads the candidates and the list of enabled voters, opens it and shares
 * the public link (/elecciones/<code>); each enabled worker votes once (secret ballot); SST closes it and
 * gets the count: the most voted are principals, the next ones alternates.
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

export type ElectionStatus = 'draft' | 'open' | 'closed';

export const ELECTION_STATUS: Record<ElectionStatus, { label: string; tone: 'idle' | 'ok' | 'info' }> = {
  draft: { label: 'En preparación', tone: 'idle' },
  open: { label: 'Votación abierta', tone: 'ok' },
  closed: { label: 'Cerrada', tone: 'info' },
};

export function isElectionStatus(value: unknown): value is ElectionStatus {
  return value === 'draft' || value === 'open' || value === 'closed';
}

export const MAX_SEATS = 4;
export const MAX_CANDIDATES = 40;
export const MAX_VOTERS_PER_LOAD = 5_000;
export const MAX_TITLE_CHARS = 150;
export const MAX_TEXT_CHARS = 1_000;
export const MAX_PHOTO_BYTES = 400 * 1024;
/** Minutes the voter has to choose after identifying (signed ballot token). */
export const BALLOT_TOKEN_TTL_MS = 15 * 60_000;
