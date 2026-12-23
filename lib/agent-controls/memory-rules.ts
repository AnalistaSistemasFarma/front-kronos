/** Shared memory of agents: types and form rules, without a database. The runtime of each agent enforces the signed result. */

export type MemoryAccess = 'read' | 'write';
export type SpaceKind = 'team' | 'company' | 'project';

export interface MemorySpace {
  code: string;
  name: string;
  kind: SpaceKind;
  members: Array<{ agent: string; name: string; access: MemoryAccess }>;
}

export interface MemoryLoan {
  id: number;
  owner: string;
  ownerName: string;
  borrower: string;
  borrowerName: string;
  topics: string[];
  access: MemoryAccess;
  reason: string;
  endsAt: string;
  createdBy: string;
}

export interface MemoryState {
  spaces: MemorySpace[];
  loans: MemoryLoan[];
  reads: Array<{ day: string; place: string; reads: number }>;
  agents: Array<{ code: string; name: string }>;
}

export const LOAN_MAX_DAYS = 366;
const TOPIC = /^[a-z0-9][a-z0-9-]{1,59}$/;
type Result<T> = { value: T } | { error: string };

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
export const isAccess = (v: unknown): v is MemoryAccess => v === 'read' || v === 'write';

/** Same form that the runtime accepts: lower case, digits and hyphens. */
export function topicCode(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

export function validateSpace(body: Record<string, unknown>): Result<{ code: string; name: string; kind: SpaceKind }> {
  const name = text(body.name, 120);
  const code = topicCode(name);
  if (!TOPIC.test(code)) return { error: 'Escriba el nombre del espacio.' };
  if (body.kind !== 'team' && body.kind !== 'company' && body.kind !== 'project') return { error: 'Escoja el tipo de espacio.' };
  return { value: { code, name, kind: body.kind } };
}

export interface LoanInput {
  owner: string;
  borrower: string;
  topics: string[];
  access: MemoryAccess;
  reason: string;
  endsAt: string;
}

/** A loan always names its topics and always ends. */
export function validateLoan(owner: string, body: Record<string, unknown>, now = new Date()): Result<LoanInput> {
  const borrower = text(body.borrower, 60);
  if (!borrower || borrower === owner) return { error: 'Escoja a qué agente se le presta la memoria.' };
  const topics = Array.isArray(body.topics) ? [...new Set(body.topics.filter((t): t is string => typeof t === 'string').map(topicCode))] : [];
  if (!topics.length || topics.length > 20 || !topics.every((t) => TOPIC.test(t))) return { error: 'Escoja de 1 a 20 temas.' };
  if (!isAccess(body.access)) return { error: 'Escoja si puede leer o también escribir.' };
  const reason = text(body.reason, 300);
  if (!reason) return { error: 'Escriba el motivo.' };
  const ends = typeof body.endsAt === 'string' ? new Date(body.endsAt) : new Date(NaN);
  const days = (ends.getTime() - now.getTime()) / 86_400_000;
  if (!(days > 0)) return { error: 'La fecha final debe ser posterior a hoy.' };
  if (days > LOAN_MAX_DAYS) return { error: 'Un préstamo dura máximo un año. Después se renueva.' };
  return { value: { owner, borrower, topics, access: body.access, reason, endsAt: ends.toISOString() } };
}
