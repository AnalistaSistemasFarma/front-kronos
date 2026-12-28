import type { RequestFlow } from './flowProgress';

/**
 * Detail of a request and of a task on phones (2026-12-28): what it is, where it is and what the person has
 * to do. Pure, so every sentence of the first screen has a test. Nothing is guessed: what the data does not
 * say has no text.
 */
export type DetailTask = {
  id: number;
  task: string;
  id_status: number;
  id_assigned: string | number | null;
  name?: string | null;
  locked?: boolean;
  display_order?: number | null;
  id_task?: number;
  is_sequential?: boolean;
  date_resolution?: string | null;
};

const RESOLVED = 2;
const CANCELLED = 3;
const RETURNED = 7;
const isOpen = (task: DetailTask) => task.id_status !== RESOLVED && task.id_status !== CANCELLED;

/** Open task of the person that nobody else holds back. */
export function myOpenTask<T extends DetailTask>(tasks: T[], userId: string | number | null | undefined): T | null {
  if (userId == null || userId === '') return null;
  return tasks.find((task) => isOpen(task) && !task.locked && String(task.id_assigned ?? '') === String(userId)) ?? null;
}

const inOrder = (tasks: DetailTask[]) => [...tasks].sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0) || (a.id_task ?? 0) - (b.id_task ?? 0));

/**
 * When a task reached its person: the end of the step before it or, when nothing held it back, the creation of the
 * request. Null when the step before has no date.
 */
export function arrivalOf(task: DetailTask, tasks: DetailTask[], createdAt: string | null | undefined): string | null {
  if (!task.is_sequential) return createdAt ?? null;
  const list = inOrder(tasks);
  const index = list.findIndex((t) => t.id === task.id);
  if (index < 0) return null;
  const previous = list[index - 1];
  return previous ? previous.date_resolution ?? null : createdAt ?? null;
}

/** The database keeps the local time and sends it as if it were UTC, so the text already has the right day and hour. */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^\d{2}:\d{2}$/;
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const bogotaDay = (now: Date) => new Date(now.getTime() - 5 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** «hoy, 8:10», «ayer, 16:20», «22 dic» or «2 dic 2025». Empty when there is no date. */
export function shortMoment(value: string | null | undefined, now = new Date()): string {
  const text = String(value ?? '');
  const date = text.slice(0, 10);
  if (!DAY.test(date)) return '';
  const [year, month, day] = date.split('-');
  const clock = text.slice(11, 16);
  const time = CLOCK.test(clock) ? `, ${clock.replace(/^0/, '')}` : '';
  if (date === bogotaDay(now)) return `hoy${time}`;
  if (date === bogotaDay(new Date(now.getTime() - 24 * 60 * 60 * 1000))) return `ayer${time}`;
  return `${Number(day)} ${MONTHS[Number(month) - 1]}${year === bogotaDay(now).slice(0, 4) ? '' : ` ${year}`}`;
}

/** «desde hoy, 8:10», «desde el 22 dic». */
export function sinceText(value: string | null | undefined, now = new Date()): string {
  const moment = shortMoment(value, now);
  return moment && `desde ${/^\d/.test(moment) ? 'el ' : ''}${moment}`;
}

export type DetailPosition = {
  kind: 'mine' | 'open' | 'returned' | 'done' | 'cancelled';
  title: string;
  detail: string;
  steps: { done: number; total: number } | null;
};

/** What the person has to do now, if anything. */
export type DetailTurn = { kind: 'authorize'; since: string | null } | { kind: 'sign' } | { kind: 'task'; name: string; since: string | null };

export type ReturnNote = { reason: string; by: string | null; at: string | null };

const RETURN_NOTE = /^Solicitud (?:devuelta\. Motivo|Rechazada):\s*([\s\S]+)$/;
const REOPEN_NOTE = /^Solicitud reabierta\b/;

/** Last note that explains why the request came back. */
export function returnNoteOf(notes: { note: string; createdBy: string | null; creation_date?: string | null }[]): ReturnNote | null {
  for (const note of [...notes].reverse()) {
    // It was reopened after that: the reason is of an earlier return.
    if (REOPEN_NOTE.test(note.note)) return null;
    const reason = RETURN_NOTE.exec(note.note)?.[1].trim();
    if (reason) return { reason, by: note.createdBy, at: note.creation_date ?? null };
  }
  return null;
}

const joined = (parts: (string | null | undefined | false)[], separator = ', ') => parts.filter(Boolean).join(separator);

export function positionOf(input: {
  statusId: number;
  statusName: string;
  flow: RequestFlow | undefined;
  tasks: DetailTask[];
  createdAt: string | null;
  /** Who handles the process, when the flow does not say who has the step. */
  handler: string | null;
  requester: string | null;
  turn: DetailTurn | null;
  canReopen: boolean;
  returned: ReturnNote | null;
  closedBy: string | null;
  closedAt: string | null;
  now?: Date;
}): DetailPosition {
  const { statusId, flow, now } = input;
  if (statusId === RETURNED) {
    return { kind: 'returned', title: input.canReopen ? 'Devuelta: corrija y reabra' : 'Devuelta para corregir', detail: joined([input.returned?.by, shortMoment(input.returned?.at, now)]), steps: null };
  }
  if (statusId === RESOLVED || statusId === CANCELLED) {
    const done = statusId === RESOLVED;
    return { kind: done ? 'done' : 'cancelled', title: done ? 'Resuelta' : 'Cancelada', detail: joined([input.closedBy, shortMoment(input.closedAt, now)]), steps: null };
  }
  const steps = flow && flow.total > 0 ? { done: flow.done, total: flow.total } : null;
  const { turn } = input;
  if (turn) {
    const title = turn.kind === 'authorize' ? 'Le toca autorizar' : turn.kind === 'sign' ? 'Le toca firmar' : `Le toca: ${turn.name}`;
    const since = turn.kind === 'sign' ? '' : sinceText(turn.since, now);
    return { kind: 'mine', title, detail: joined([since && since.replace('desde', 'Desde'), input.requester && `Pide ${input.requester}`], ' · '), steps };
  }
  const step = flow?.steps.find((s) => s.status === 'current');
  if (!step) return { kind: 'open', title: input.statusName || 'Abierta', detail: input.handler ? `La atiende ${input.handler}` : '', steps };
  const task = input.tasks.find((t) => isOpen(t) && t.task.trim() === step.name.trim());
  const since = task ? sinceText(arrivalOf(task, input.tasks, input.createdAt), now) : '';
  const [first, ...others] = step.assignees;
  const people = first ? `${first}${others.length > 0 ? ` y ${others.length} más` : ''}` : '';
  return { kind: 'open', title: step.name, detail: people ? joined([people, since]) : since.replace('desde', 'Desde'), steps };
}
