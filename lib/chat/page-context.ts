/**
 * PAGE CONTEXT OF A CHAT MESSAGE ("Editar con IA" in Mis tableros, 2026-12-10, Nicolás Rivera,
 * SynerLink conv 6 msgs 1751–1755).
 *
 * When a person writes from the chat docked next to a dashboard, the agent must know WHICH
 * dashboard to change. The message carries one last line with that context. It travels inside the
 * body (like any text), so every channel and bridge of the fleet receives it without changes; the
 * SynerLink bubbles hide it and show a small "Sobre el tablero #N" note instead.
 *
 * The line is a hint for the agent, never a permission: dashboard_save still checks the owner,
 * the page owner and the sources on the server.
 */

export interface DashboardPageContext {
  pageId: number;
  title: string;
  version: number | null;
}

/** Start of the context line. Keep it stable: the bubbles look for it to hide it. */
export const PAGE_CONTEXT_MARK = '[Contexto SynerLink: tablero #';

function cleanTitle(title: string): string {
  return title.replace(/[\r\n[\]"]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** The context line for a dashboard (one line, no newlines). */
export function dashboardContextLine(ctx: DashboardPageContext): string {
  const v = ctx.version ? `, versión ${ctx.version}` : '';
  return (
    `${PAGE_CONTEXT_MARK}${ctx.pageId} "${cleanTitle(ctx.title)}"${v}, /process/my-dashboards/${ctx.pageId}. ` +
    `Para cambiarlo lea la definición con dashboard_get y guarde una versión nueva con dashboard_save (pageId ${ctx.pageId}), ` +
    `con el conversation_id y el message_id de este mensaje.]`
  );
}

/** Body to send: the text plus the context line (nothing is added to an empty body). */
export function withPageContext(body: string, contextLine: string | null | undefined): string {
  const text = body.trim();
  if (!text || !contextLine) return body;
  if (text.includes(PAGE_CONTEXT_MARK)) return body;
  return `${text}\n\n${contextLine}`;
}

/** Splits a stored body into the visible text and the dashboard id of its context line (if any). */
export function splitPageContext(body: string): { text: string; pageId: number | null } {
  if (typeof body !== 'string') return { text: body, pageId: null };
  const at = body.lastIndexOf(PAGE_CONTEXT_MARK);
  if (at < 0) return { text: body, pageId: null };
  const tail = body.slice(at);
  // Only a context line that is the LAST line of the message is hidden.
  if (tail.includes('\n') || !tail.trimEnd().endsWith(']')) return { text: body, pageId: null };
  const id = Number(/^\[Contexto SynerLink: tablero #(\d{1,9})/.exec(tail)?.[1]);
  return { text: body.slice(0, at).trimEnd(), pageId: Number.isInteger(id) && id > 0 ? id : null };
}
