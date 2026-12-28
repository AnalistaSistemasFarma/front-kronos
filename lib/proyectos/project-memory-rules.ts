/** Memory of a project: words and rules, without a database. The members see it and correct it; the agents of the project add to it. */

export const MEMORY_KINDS = { decision: 'Decisión', agreement: 'Acuerdo', owner: 'Responsable', open_point: 'Punto abierto', fact: 'Dato' } as const;
export type MemoryKind = keyof typeof MEMORY_KINDS;
export const MEMORY_STATUS = { active: 'Vigente', superseded: 'Reemplazado', resolved: 'Resuelto', removed: 'Retirado' } as const;
export type MemoryStatus = keyof typeof MEMORY_STATUS;

export const MAX_MEMORY_BODY = 600;
export const MAX_AGENT_OPERATIONS = 12;
export const MAX_ACTIVE_MEMORY = 300;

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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || date > today) return { error: 'La fecha no es válida o es futura.' };
  return { value: { kind, body, responsible: one(raw.responsible, 200) || null, date } };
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

/** The same fact written again. What a person removed never comes back through an agent. */
export function sameMemory(a: string, b: string): boolean {
  const words = (t: string) => new Set(t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return false;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.max(x.size, y.size) >= 0.85;
}

/** A person wrote or corrected the item after that message: the message does not bring the old version back. `sentAt`: ISO, UTC. */
export function personHasLastWord(item: Pick<MemoryItem, 'byAgent' | 'updatedBy' | 'updatedAt' | 'date'>, sentAt: string): boolean {
  if (item.updatedBy && item.updatedAt) return sentAt <= item.updatedAt;
  return !item.byAgent && sentAt.slice(0, 10) < item.date;
}

export const memoryLine = (m: Pick<MemoryItem, 'kind' | 'body' | 'responsible'>) => `${MEMORY_KINDS[m.kind]}: ${m.body}${m.responsible ? ` (${m.responsible})` : ''}`;
