/**
 * Short, user-readable reason of a database error (2026-12-18), so a failed
 * save tells what went wrong instead of a generic message. Only the SQL Server
 * message is returned (no stack, no connection data), cut to 300 characters.
 */
export function dbErrorDetail(err: unknown): string | null {
  const e = (err ?? {}) as { meta?: { message?: unknown }; message?: unknown; code?: unknown };
  const raw = typeof e.meta?.message === 'string' ? e.meta.message : typeof e.message === 'string' ? e.message : '';
  if (!raw) return null;
  // Prisma wraps the server message: keep the part SQL Server wrote.
  const m = /Message:\s*`?([^`]+)`?/i.exec(raw) ?? /Code:[\s\S]*?Message:\s*([\s\S]+)$/i.exec(raw);
  const text = (m ? m[1] : raw).replace(/\s+/g, ' ').trim();
  if (/password|login failed|connect(ion)? string|server=/i.test(text)) return 'Error de conexión con la base de datos.';
  return text.slice(0, 300) || null;
}
