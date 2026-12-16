import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { withMssqlPool } from '../../../../lib/mssqlPool';
import { getPharmacovigilanceManageCompanyIds } from '../../../../lib/pharmacovigilance/access';
import { MAX_MESSAGE_CHARS, MAX_SUBJECT_CHARS, cleanMessage, isCaseStatusKey } from '../../../../lib/pharmacovigilance/cases';
import { CasesUnavailableError, getTemplate, listTemplates, saveTemplate } from '../../../../lib/pharmacovigilance/casesDb';

export const dynamic = 'force-dynamic';

async function manageCompanies(): Promise<{ email: string; userId: string | null; companies: number[] } | NextResponse> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email ? String(session.user.email) : null;
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const companies = await getPharmacovigilanceManageCompanyIds(email);
  if (companies.length === 0) {
    return NextResponse.json({ error: 'Administrar plantillas requiere el permiso «Gestionar farmacovigilancia».' }, { status: 403 });
  }
  const id = (session?.user as { id?: string } | undefined)?.id;
  return { email, userId: id ? String(id) : null, companies };
}

/** GET: templates (shared and of the companies the user manages), active and inactive. */
export async function GET() {
  const ctx = await manageCompanies();
  if (ctx instanceof NextResponse) return ctx;
  try {
    const r = await withMssqlPool((pool) => listTemplates(pool, ctx.companies, true));
    return NextResponse.json({ available: r.available, templates: r.templates, companies: ctx.companies }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('Error listing pharmacovigilance templates:', err);
    return NextResponse.json({ error: 'No se pudieron consultar las plantillas.' }, { status: 500 });
  }
}

/** POST { id?, companyId?, name, subject, body, statusKey?, active, displayOrder }: create or update. */
export async function POST(req: Request) {
  const ctx = await manageCompanies();
  if (ctx instanceof NextResponse) return ctx;
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ error: 'Cuerpo inválido' }, { status: 400 });

  const id = Number.isInteger(b.id) && (b.id as number) > 0 ? (b.id as number) : null;
  const companyId = b.companyId == null ? null : Number(b.companyId);
  if (companyId !== null && !ctx.companies.includes(companyId)) {
    return NextResponse.json({ error: 'No administra plantillas de esa empresa.' }, { status: 403 });
  }
  const name = cleanMessage(b.name, 120);
  const subject = cleanMessage(b.subject, MAX_SUBJECT_CHARS);
  const body = cleanMessage(b.body, MAX_MESSAGE_CHARS);
  const statusKey = b.statusKey == null || b.statusKey === '' ? null : b.statusKey;
  if (!name || !subject || !body) return NextResponse.json({ error: 'Escriba el nombre, el asunto y el texto.' }, { status: 400 });
  if (statusKey !== null && !isCaseStatusKey(statusKey)) return NextResponse.json({ error: 'Estado no válido' }, { status: 400 });

  try {
    const savedId = await withMssqlPool(async (pool) => {
      if (id) {
        const current = await getTemplate(pool, id);
        if (!current || (current.companyId !== null && !ctx.companies.includes(current.companyId))) return null;
      }
      return saveTemplate(pool, {
        id,
        companyId,
        name,
        subject,
        body,
        statusKey,
        active: b.active !== false,
        displayOrder: Number.isInteger(b.displayOrder) ? (b.displayOrder as number) : 0,
        userId: ctx.userId,
      });
    });
    if (savedId === null) return NextResponse.json({ error: 'Plantilla no encontrada' }, { status: 404 });
    return NextResponse.json({ ok: true, id: savedId });
  } catch (err) {
    if (err instanceof CasesUnavailableError) return NextResponse.json({ error: err.message }, { status: 503 });
    console.error('Error saving a pharmacovigilance template:', err);
    return NextResponse.json({ error: 'No se pudo guardar la plantilla.' }, { status: 500 });
  }
}
