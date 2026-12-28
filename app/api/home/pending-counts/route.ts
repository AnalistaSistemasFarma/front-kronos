import { jsonNoStore, resolveSessionUser, serverError, unauthorized } from '../../../../lib/chat/http';
import { loadPendingCounts } from '../../../../lib/home/pendingCounts';
import { cachedPendingCounts } from '../../../../lib/home/pendingCountsCache';

export const dynamic = 'force-dynamic';

/**
 * GET /api/home/pending-counts: { authorizations, tasks } of the person in session. It takes no parameters.
 *
 * api-auth-audit: permission only two totals of the session user; the authorizations go through the rule of Autorizaciones (company, subprocess, type and department grants) inside the SQL of lib/home/pendingCounts.ts
 */
export async function GET() {
  try {
    const user = await resolveSessionUser();
    if (!user) return unauthorized();
    return jsonNoStore(await cachedPendingCounts(user.id, () => loadPendingCounts(user.id)));
  } catch (error) {
    return serverError('GET /api/home/pending-counts', error);
  }
}
