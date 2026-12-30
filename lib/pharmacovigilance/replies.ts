import type { AccesoCorreo } from '../correo/db';
import type { ThreadReply } from '../correo/service';
import { MAX_SUBJECT_CHARS } from './cases';
import type { NewEvent } from './casesDb';

/**
 * Replies of the reporter to the case e-mails. A case e-mail is sent through the Correo module with its
 * thread linked to the request (email route); here the linked threads are read from the mailbox they were
 * sent from (the program shared mailbox or the mailbox of whoever sent each one), and every new reply becomes a case event «Respuesta recibida por correo» (email_in). The
 * request screen merges those events into «Historial de interacciones», so no request note is added
 * (it would show the same reply twice).
 */

export type ThreadLink = { idLink: number; idUser: string; mailbox: string; conversationId: string; idRequest: number };

export type CollectRepliesDeps = {
  /** Correo mode of this environment: 'off' means replies cannot be read here. */
  mode: 'off' | 'mock' | 'graph';
  links: (requestId: number) => Promise<ThreadLink[]>;
  /**
   * Correo access to read a thread: the program shared mailbox it was sent from, or the mailbox of the person
   * who sent it (null when that person is inactive or without the module).
   */
  accessOf: (link: ThreadLink) => Promise<AccesoCorreo | null>;
  readThread: (access: AccesoCorreo, link: ThreadLink, onReply: (reply: ThreadReply) => Promise<void>) => Promise<{ added: number }>;
  record: (event: NewEvent) => Promise<unknown>;
};

export type CollectRepliesResult = { added: number; errors: number; unavailable: boolean };

/** Case event for one reply of the reporter. */
export function replyEvent(requestId: number, reply: ThreadReply): NewEvent {
  const sender = reply.from.correo || null;
  return {
    requestId,
    type: 'email_in',
    statusKey: null,
    visibility: 'reporter',
    channel: 'email',
    message: reply.text.trim() || '(Correo sin texto)',
    emailTo: sender,
    emailSubject: reply.subject ? reply.subject.slice(0, MAX_SUBJECT_CHARS) : null,
    templateId: null,
    userId: null,
    userName: reply.from.nombre || sender,
  };
}

export async function collectCaseReplies(requestId: number, deps: CollectRepliesDeps): Promise<CollectRepliesResult> {
  if (deps.mode === 'off') return { added: 0, errors: 0, unavailable: true };
  const links = await deps.links(requestId);
  const accessCache = new Map<string, Promise<AccesoCorreo | null>>();
  let added = 0;
  let errors = 0;
  for (const link of links) {
    const key = `${link.idUser}|${link.mailbox.toLowerCase()}`;
    if (!accessCache.has(key)) accessCache.set(key, deps.accessOf(link));
    const access = await accessCache.get(key)!;
    if (!access) continue;
    try {
      const r = await deps.readThread(access, link, async (reply) => {
        await deps.record(replyEvent(requestId, reply));
      });
      added += r.added;
    } catch (err) {
      errors++;
      console.error('Pharmacovigilance: could not read the replies of a linked thread:', err);
    }
  }
  return { added, errors, unavailable: false };
}

/** Light per-request throttle for the automatic check when the case opens (the button forces it). */
const lastCheck = new Map<number, number>();
export const AUTO_CHECK_INTERVAL_MS = 30_000;

export function shouldCheck(requestId: number, force: boolean, now = Date.now()): boolean {
  const last = lastCheck.get(requestId);
  if (!force && last !== undefined && now - last < AUTO_CHECK_INTERVAL_MS) return false;
  lastCheck.set(requestId, now);
  if (lastCheck.size > 2000) lastCheck.delete(lastCheck.keys().next().value as number);
  return true;
}
