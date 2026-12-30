import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../../../auth/[...nextauth]/route';
import { withMssqlPool } from '../../../../../../lib/mssqlPool';
import { prisma } from '../../../../../../lib/prisma';
import { getCorreoAccess, threadLinksOfRequest } from '../../../../../../lib/correo/db';
import { correoDeps } from '../../../../../../lib/correo/runtime';
import { readThreadReplies } from '../../../../../../lib/correo/service';
import { caseAccess } from '../../../../../../lib/pharmacovigilance/caseDetail';
import { CasesUnavailableError, recordEvent } from '../../../../../../lib/pharmacovigilance/casesDb';
import { findProgramMailbox, sharedMailboxAccess } from '../../../../../../lib/pharmacovigilance/mailbox';
import { collectCaseReplies, shouldCheck } from '../../../../../../lib/pharmacovigilance/replies';

export const dynamic = 'force-dynamic';

/**
 * POST { force? }: reads the replies of the reporter to the case e-mails (threads linked when the e-mail
 * was sent) and stores the new ones in the case history («Respuesta recibida por correo»). Called when the
 * case opens (throttled per request) and by «Buscar respuestas» (force). Any person who can view the case
 * may trigger it; each thread is read from the mailbox it was sent from, through the Correo application
 * permission: the program shared mailbox of the company, or the mailbox of the person who sent it while that
 * person still has the Correo module.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email ? String(session.user.email) : null;
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });

  const { id } = await params;
  const requestId = Number.parseInt(id, 10);
  if (!Number.isInteger(requestId) || requestId <= 0) return NextResponse.json({ error: 'Identificador inválido' }, { status: 400 });
  const body = (await req.json().catch(() => null)) as { force?: unknown } | null;
  const force = body?.force === true;

  try {
    const access = await withMssqlPool((pool) => caseAccess(pool, email, requestId));
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
    if (!shouldCheck(requestId, force)) return NextResponse.json({ added: 0, skipped: true });

    const deps = correoDeps();
    const result = await collectCaseReplies(requestId, {
      mode: deps.cfg.modo,
      links: (rid) => threadLinksOfRequest(deps.db, rid),
      accessOf: async (link) => {
        // Thread of the program shared mailbox: read from it, only if it is the mailbox of THIS case's company and program.
        const box = await withMssqlPool((pool) => findProgramMailbox(pool, link.mailbox));
        if (box) {
          if (box.companyId !== access.companyId || box.program !== access.program) return null;
          const sender = await prisma.user.findFirst({ where: { id: link.idUser }, select: { name: true } });
          return sharedMailboxAccess(box, { idUser: link.idUser, name: sender?.name?.trim() ?? '' });
        }
        const owner = await prisma.user.findFirst({ where: { id: link.idUser, isActive: true }, select: { email: true } });
        return owner?.email ? getCorreoAccess(prisma, owner.email) : null;
      },
      readThread: (ownerAccess, link, onReply) => readThreadReplies(deps, ownerAccess, link, onReply),
      record: (event) => withMssqlPool((pool) => recordEvent(pool, event)),
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof CasesUnavailableError) return NextResponse.json({ added: 0, unavailable: true });
    console.error('Error reading pharmacovigilance e-mail replies:', err);
    return NextResponse.json({ error: 'No se pudieron revisar las respuestas.' }, { status: 500 });
  }
}
