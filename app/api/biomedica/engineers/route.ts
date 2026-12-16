import { prisma } from '../../../../lib/prisma';
import { biomedEngineerEmails } from '../../../../lib/biomedica/returns';
import { errorResponse, jsonNoStore } from '../../sgc/_lib/context';
import { biomedContext } from '../_acceso';

export const dynamic = 'force-dynamic';

/** GET ?company= — biomedical engineers of the company (responsible of a maintenance) and whether the user administers the schedule. 2026-12-15. */
export async function GET(request: Request) {
  try {
    const c = await biomedContext(request, new URL(request.url).searchParams.get('company'));
    if (c instanceof Response) return c;
    const emails = await biomedEngineerEmails(prisma, c.access.idCompany);
    const users = emails.length ? await prisma.user.findMany({ where: { email: { in: emails } }, select: { email: true, name: true } }) : [];
    const names = new Map(users.map((u) => [u.email?.toLowerCase() ?? '', u.name]));
    return jsonNoStore({
      canAdmin: Boolean(c.access.canAdmin),
      engineers: emails.map((email) => ({ email, name: names.get(email) || email })).sort((a, b) => a.name.localeCompare(b.name, 'es')),
    });
  } catch (error) {
    return errorResponse(error, 'biomedica:engineers');
  }
}
