import { sql, getPool } from '../../../../lib/mssqlPool';
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../auth/[...nextauth]/route';

export const dynamic = 'force-dynamic';

export async function PATCH(req) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const { id, all } = body;
    // Every notice of one row of the panel, in one request.
    const ids = Array.isArray(body.ids) ? body.ids.filter((n) => Number.isInteger(n) && n > 0).slice(0, 100) : [];
    // Newest notice the person had on screen: one that arrives during «Deshacer» stays unread.
    const upTo = Number.isInteger(body.upTo) && body.upTo > 0 ? body.upTo : null;

    const userEmail = String(session.user.email || '')
      .trim()
      .toLowerCase();

    const pool = await getPool();

    if (all === true) {
      await pool
        .request()
        .input('email', sql.NVarChar(255), userEmail)
        .input('upTo', sql.Int, upTo)
        .query(
          `UPDATE notifications SET read_at = GETUTCDATE()
           WHERE LOWER(LTRIM(RTRIM(email))) = @email AND read_at IS NULL
             AND (@upTo IS NULL OR id <= @upTo)`
        );
    } else if (ids.length > 0) {
      const request = pool.request().input('email', sql.NVarChar(255), userEmail);
      ids.forEach((value, i) => request.input(`id${i}`, sql.Int, value));
      await request.query(
        `UPDATE notifications SET read_at = GETUTCDATE()
         WHERE id IN (${ids.map((_, i) => `@id${i}`).join(', ')})
           AND LOWER(LTRIM(RTRIM(email))) = @email AND read_at IS NULL`
      );
    } else if (id) {
      await pool
        .request()
        .input('id', sql.Int, id)
        .input('email', sql.NVarChar(255), userEmail)
        .query(
          `UPDATE notifications SET read_at = GETUTCDATE()
           WHERE id = @id AND LOWER(LTRIM(RTRIM(email))) = @email AND read_at IS NULL`
        );
    } else {
      return NextResponse.json({ error: 'Debe enviarse id, ids o all=true' }, { status: 400 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[PATCH /api/notifications/read] Error:', err);
    return NextResponse.json({ error: 'Error al marcar como leída' }, { status: 500 });
  }
}
