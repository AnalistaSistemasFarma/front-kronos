/**
 * Rows of the notifications panel (2026-12-28): the notices of one matter are one row, and the rows
 * go by day. Pure: the bell, its number and its tests use the same rules.
 */
import { inferNotificationPath } from './resolveNotificationTarget';

export interface BellNotification {
  id: number;
  title: string;
  body: string;
  url: string | null;
  read_at: string | null;
  created_at: string;
}

export interface NotificationRow {
  key: string;
  /** The newest notice: its text is the one shown and its link the one opened. */
  latest: BellNotification;
  /** Every notice of the matter in the list, newest first. */
  ids: number[];
  path: string | null;
}

export type DayGroup = { label: 'Hoy' | 'Ayer' | 'Antes'; rows: NotificationRow[] };

const time = (n: BellNotification) => Date.parse(n.created_at) || 0;

/**
 * What a notice is about, taken from its link. `from` only says where to go back to. A link without
 * an id opens a general page (invoices, users…): there, only identical notices are the same matter.
 */
export function matterKey(notification: BellNotification, path = inferNotificationPath(notification)): string {
  if (!path) return `text:${notification.title}|${notification.body}`;
  const url = new URL(path, 'http://local');
  url.searchParams.delete('from');
  url.searchParams.sort();
  const link = `${url.host === 'local' ? '' : url.host}${url.pathname.replace(/\/$/, '')}${url.search}`;
  const hasId = /\/\d+(\/|$)/.test(url.pathname) || [...url.searchParams.entries()].some(([name, value]) => /id$|docEntry|highlight/i.test(name) && value && !/^companyId$/i.test(name));
  return hasId ? link : `${link}|${notification.title}|${notification.body}`;
}

export function groupByMatter(notifications: BellNotification[]): NotificationRow[] {
  const rows = new Map<string, NotificationRow>();
  for (const notification of [...notifications].sort((a, b) => time(b) - time(a) || b.id - a.id)) {
    const path = inferNotificationPath(notification);
    const key = matterKey(notification, path);
    const row = rows.get(key);
    if (row) row.ids.push(notification.id);
    else rows.set(key, { key, latest: notification, ids: [notification.id], path });
  }
  return [...rows.values()];
}

const startOfDay = (date: Date, daysBack = 0) => new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysBack).getTime();

export function groupByDay(rows: NotificationRow[], now = new Date()): DayGroup[] {
  const today = startOfDay(now);
  const yesterday = startOfDay(now, 1);
  const groups: DayGroup[] = [
    { label: 'Hoy', rows: rows.filter((r) => time(r.latest) >= today) },
    { label: 'Ayer', rows: rows.filter((r) => time(r.latest) >= yesterday && time(r.latest) < today) },
    { label: 'Antes', rows: rows.filter((r) => time(r.latest) < yesterday) },
  ];
  return groups.filter((g) => g.rows.length > 0);
}

/** «10:52» for today and yesterday, «24 dic» before. */
export function rowTime(createdAt: string, now = new Date()): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return '';
  if (date.getTime() >= startOfDay(now, 1)) return date.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(/^0/, '');
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString('es-CO', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) }).replace(/ de /g, ' ').replace('.', '');
}

/** The server sends at most 50: with more behind, the number says so instead of giving a false total. */
export const countLabel = (rows: number, hasMore: boolean) => (hasMore ? `${rows}+` : String(rows));
