import { jsonNoStore, resolveSessionUser, serverError, unauthorized } from '../../../../lib/chat/http';
import { loadPendingCounts } from '../../../../lib/home/pendingCounts';
import { cachedPendingCounts } from '../../../../lib/home/pendingCountsCache';

export const dynamic = 'force-dynamic';

/** GET /api/home/pending-counts: { authorizations, tasks } of the person in session. It takes no parameters. */
export async function GET() {
  try {
    const user = await resolveSessionUser();
    if (!user) return unauthorized();
    return jsonNoStore(await cachedPendingCounts(user.id, () => loadPendingCounts(user.id)));
  } catch (error) {
    return serverError('GET /api/home/pending-counts', error);
  }
}
