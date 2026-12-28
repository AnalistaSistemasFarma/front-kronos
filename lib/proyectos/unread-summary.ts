/**
 * Unread detail of the projects, grouped for the screens (2026-12-26). PURE module.
 *
 * The number of the Proyectos tab counts CONVERSATIONS with new messages, so a project and a group
 * count conversations too: their sum is the tab's number. The server details up to 30 of them; the
 * rest is `hidden`, and then every count is a minimum.
 */
import type { ItemNoLeidoDto } from './iconoHeader';

export interface UnreadSummary {
  /** Conversations with new messages, per project. */
  byProject: ReadonlyMap<number, number>;
  /** New messages, per conversation. */
  byConversation: ReadonlyMap<number, number>;
  /** Same number as the tab. */
  total: number;
  /** Conversations counted in the total and not detailed. */
  hidden: number;
}

export const NO_UNREAD: UnreadSummary = { byProject: new Map(), byConversation: new Map(), total: 0, hidden: 0 };

type UnreadItem = Pick<ItemNoLeidoDto, 'idProject' | 'idConversation' | 'noLeidos'>;

export function summarizeUnread(items: readonly UnreadItem[], total: number): UnreadSummary {
  const byProject = new Map<number, number>();
  const byConversation = new Map<number, number>();
  for (const item of items) {
    byProject.set(item.idProject, (byProject.get(item.idProject) ?? 0) + 1);
    byConversation.set(item.idConversation, item.noLeidos);
  }
  const all = Math.max(total, items.length);
  return { byProject, byConversation, total: all, hidden: all - items.length };
}

/** Conversations with new messages in a group of projects. */
export function unreadIn(projects: readonly { idProject: number }[], unread: UnreadSummary): number {
  return projects.reduce((n, p) => n + (unread.byProject.get(p.idProject) ?? 0), 0);
}
