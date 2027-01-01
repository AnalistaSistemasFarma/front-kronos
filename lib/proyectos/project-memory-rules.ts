/** Memory of a project: words and rules, without a database. The members see it and correct it; the agents of the project add to it. */

export const MEMORY_KINDS = { decision: 'Decisión', agreement: 'Acuerdo', owner: 'Responsable', open_point: 'Punto abierto', fact: 'Dato' } as const;
export type MemoryKind = keyof typeof MEMORY_KINDS;
export const MEMORY_STATUS = { active: 'Vigente', superseded: 'Reemplazado', resolved: 'Resuelto', removed: 'Retirado' } as const;
export type MemoryStatus = keyof typeof MEMORY_STATUS;

export const MAX_MEMORY_BODY = 600;
export const MAX_AGENT_OPERATIONS = 12;
export const MAX_ACTIVE_MEMORY = 300;
const OLDEST_DAY = '2000-01-01';

export interface MemoryItem {
  id: number;
  kind: MemoryKind;
  body: string;
  responsible: string | null;
  date: string;
  status: MemoryStatus;
  replacedBy: number | null;
  idConversation: number | null;
  conversationTitle: string | null;
  idMessage: number | null;
  /** An agent, or a person. */
  author: string;
  byAgent: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
  createdAt: string;
}

export interface MemoryInput {
  kind: MemoryKind;
  body: string;
  responsible: string | null;
  date: string;
}

export type MemoryOperation = ({ op: 'add'; messageId: number; replaces: number | null } & MemoryInput) | { op: 'resolve'; id: number; messageId: number };

type Check<T> = { value: T } | { error: string };
const one = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export function validateMemory(raw: Record<string, unknown>, today: string): Check<MemoryInput> {
  const kind = String(raw.kind ?? '') as MemoryKind;
  if (!Object.hasOwn(MEMORY_KINDS, kind)) return { error: 'Escoja el tipo: decisión, acuerdo, responsable, punto abierto o dato.' };
  if (typeof raw.body === 'string' && raw.body.trim().length > MAX_MEMORY_BODY) return { error: `El texto no puede pasar de ${MAX_MEMORY_BODY} caracteres.` };
  const body = one(raw.body, MAX_MEMORY_BODY);
  if (body.length < 5) return { error: 'Escriba el texto.' };
  const date = raw.date === undefined || raw.date === null || raw.date === '' ? today : String(raw.date);
  if (!isDay(date) || date > today) return { error: 'La fecha no es válida o es futura.' };
  return { value: { kind, body, responsible: one(raw.responsible, 200) || null, date } };
}

/** A day that exists: `Date.parse` alone turns 2026-02-30 into another day. */
function isDay(date: string): boolean {
  const time = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date) : NaN;
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === date && date >= OLDEST_DAY;
}

const id = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;

export function validateOperations(raw: unknown, today: string): Check<MemoryOperation[]> {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_AGENT_OPERATIONS) return { error: `Send 1 to ${MAX_AGENT_OPERATIONS} operations.` };
  const out: MemoryOperation[] = [];
  for (const item of raw as Array<Record<string, unknown> | null>) {
    if (!item || typeof item !== 'object' || !id(item.messageId)) return { error: 'Each operation needs its source message.' };
    if (item.op === 'resolve') {
      if (!id(item.id)) return { error: 'resolve needs the id of the item.' };
      out.push({ op: 'resolve', id: item.id, messageId: item.messageId });
      continue;
    }
    if (item.op !== 'add' || (item.replaces !== undefined && item.replaces !== null && !id(item.replaces))) return { error: 'Unknown operation.' };
    const memory = validateMemory(item, today);
    if ('error' in memory) return memory;
    out.push({ op: 'add', messageId: item.messageId, replaces: (item.replaces as number | undefined) ?? null, ...memory.value });
  }
  return { value: out };
}

const plainText = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Every number of the text, sorted, and if it says "no". "10 días" and "20 días" are two facts; "1.000" and "1000" are one number. */
const exactPart = (t: string) => [...(t.match(/\d[\d.,]*/g) ?? []).map((n) => n.replace(/[.,]$/, '').replace(/[.,](?=\d{3}\b)/g, '')).sort(), /\bno\b/.test(t)].join('|');

/** The same fact written again. What a person removed never comes back through an agent. */
export function sameMemory(a: string, b: string): boolean {
  const [one, other] = [plainText(a), plainText(b)];
  if (exactPart(one) !== exactPart(other)) return false;
  const words = (t: string) => new Set(t.match(/[a-z]{3,}/g) ?? []);
  const [x, y] = [words(one), words(other)];
  if (!x.size || !y.size) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.max(x.size, y.size) >= 0.85;
}

/** A person wrote it or corrected it. Only a later message of a person changes it. */
export const isOfPerson = (item: Pick<MemoryItem, 'byAgent' | 'updatedBy'>) => !item.byAgent || Boolean(item.updatedBy);

/** A person wrote or corrected the item after that message: the message does not bring the old version back. `sentAt`: ISO, UTC. */
export function personHasLastWord(item: Pick<MemoryItem, 'byAgent' | 'updatedBy' | 'updatedAt' | 'createdAt'>, sentAt: string): boolean {
  return isOfPerson(item) && sentAt <= (item.updatedAt ?? item.createdAt);
}

/** A person deleted the text for ever. Only who and when stay. */
export const isErased = (item: Pick<MemoryItem, 'status' | 'body'>) => item.status === 'removed' && item.body === '';

export const memoryLine = (m: Pick<MemoryItem, 'kind' | 'body' | 'responsible'>) => `${MEMORY_KINDS[m.kind]}: ${m.body}${m.responsible ? ` (${m.responsible})` : ''}`;
