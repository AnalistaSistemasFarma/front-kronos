import { MAX_SEATS, MAX_TEXT_CHARS, MAX_TITLE_CHARS, isCommitteeKey, type CommitteeKey } from './constants';

/** Validation of what the internal screen sends (pure, unit tested). */

export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const v = value.replace(/\r\n/g, '\n').trim().slice(0, max);
  return v || null;
}

function parseDate(value: unknown): Date | null | 'invalid' {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return 'invalid';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? 'invalid' : d;
}

export type ElectionFields = {
  committee: CommitteeKey;
  title: string;
  description: string | null;
  periodLabel: string | null;
  seats: number;
  opensAt: Date | null;
  closesAt: Date | null;
};

export function parseElectionFields(body: Record<string, unknown>): { value: ElectionFields } | { error: string } {
  if (!isCommitteeKey(body.committee)) return { error: 'Elija el comité.' };
  const title = cleanText(body.title, MAX_TITLE_CHARS);
  if (!title) return { error: 'Escriba el nombre de la elección.' };
  const seats = Number(body.seats);
  if (!Number.isInteger(seats) || seats < 1 || seats > MAX_SEATS) return { error: `Los puestos de los trabajadores van de 1 a ${MAX_SEATS}.` };
  const opensAt = parseDate(body.opensAt);
  const closesAt = parseDate(body.closesAt);
  if (opensAt === 'invalid' || closesAt === 'invalid') return { error: 'Las fechas no son válidas.' };
  if (opensAt && closesAt && closesAt <= opensAt) return { error: 'El cierre debe ser después de la apertura.' };
  return {
    value: {
      committee: body.committee,
      title,
      description: cleanText(body.description, MAX_TEXT_CHARS),
      periodLabel: cleanText(body.periodLabel, 60),
      seats,
      opensAt,
      closesAt,
    },
  };
}

export type CandidateFields = { fullName: string; area: string | null; position: string | null; proposal: string | null };

export function parseCandidateFields(body: Record<string, unknown>): { value: CandidateFields } | { error: string } {
  const fullName = cleanText(body.fullName, 150);
  if (!fullName || fullName.split(/\s+/).length < 2) return { error: 'Escriba el nombre completo del candidato.' };
  return {
    value: {
      fullName,
      area: cleanText(body.area, 120),
      position: cleanText(body.position, 120),
      proposal: cleanText(body.proposal, MAX_TEXT_CHARS),
    },
  };
}

/** Is the election accepting votes right now? */
export function isVotingOpen(e: { status: string; opensAt: string | null; closesAt: string | null }, now = Date.now()): boolean {
  if (e.status !== 'open') return false;
  if (e.opensAt && new Date(e.opensAt).getTime() > now) return false;
  if (e.closesAt && new Date(e.closesAt).getTime() <= now) return false;
  return true;
}
