import { getServerSession } from 'next-auth';
import { NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { withMssqlPool } from '../../../../lib/mssqlPool';
import { getPharmacovigilanceManageCompanyIds } from '../../../../lib/pharmacovigilance/access';
import { MAX_MESSAGE_CHARS, MAX_SUBJECT_CHARS, cleanMessage, isCaseStatusKey } from '../../../../lib/pharmacovigilance/cases';
import { CasesUnavailableError, getTemplate, listTemplates, saveTemplate } from '../../../../lib/pharmacovigilance/casesDb';
import { VIGILANCE_MODULE_KEYS, isVigilanceModuleKey, type VigilanceProgram } from '../../../../lib/pharmacovigilance/constants';

export const dynamic = 'force-dynamic';

type ManageContext = {
  email: string;
  userId: string | null;
  /** Companies managed per program (only programs with at least one company). */
  byProgram: Partial<Record<VigilanceProgram, number[]>>;
  companies: number[];
};

async function manageContext(): Promise<ManageContext | NextResponse> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email ? String(session.user.email) : null;
  if (!email) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const byProgram: Partial<Record<VigilanceProgram, number[]>> = {};
  for (const program of VIGILANCE_MODULE_KEYS) {
    const ids = await getPharmacovigilanceManageCompanyIds(email, program);
    if (ids.length > 0) byProgram[program] = ids;
  }
  const companies = [...new Set(Object.values(byProgram).flat())];
  if (companies.length === 0) {
    return NextResponse.json(
      { error: 'Administrar plantillas requiere el permiso «Gestionar farmacovigilancia» o «Gestionar tecnovigilancia».' },
      { status: 403 }
    );
  }
  const id = (session?.user as { id?: string } | undefined)?.id;
  return { email, userId: id ? String(id) : null, byProgram, companies };
}

/** GET: templates (shared and of the companies the user manages), active and inactive. */
export async function GET() {
  const ctx = await manageContext();
  if (ctx instanceof NextResponse) return ctx;
  const programs = Object.keys(ctx.byProgram) as VigilanceProgram[];
  try {
    // Somebody who manages one program only sees that program's templates and the shared ones.
    const r = await withMssqlPool((pool) => listTemplates(pool, ctx.companies, true, programs.length === 1 ? programs[0] : null));
    return NextResponse.json(
      { available: r.available, templates: r.templates, companies: ctx.companies, programs },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('Error listing pharmacovigilance templates:', err);
    return NextResponse.json({ error: 'No se pudieron consultar las plantillas.' }, { status: 500 });
  }
}

/** POST { id?, companyId?, program?, name, subject, body, statusKey?, active, displayOrder }: create or update. */
export async function POST(req: Request) {
  const ctx = await manageContext();
  if (ctx instanceof NextResponse) return ctx;
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ error: 'Cuerpo inválido' }, { status: 400 });

  const program = b.program == null || b.program === '' ? null : b.program;
  if (program !== null && !isVigilanceModuleKey(program)) return NextResponse.json({ error: 'Programa no válido' }, { status: 400 });
  // A template for one program needs «Gestionar» of that program. A shared one (both programs) is
  // editable by any manager, as before the split: existing templates are shared and every company
  // must keep editing them.
  const allowedCompanies = program !== null ? (ctx.byProgram[program] ?? []) : ctx.companies;
  if (allowedCompanies.length === 0) {
    return NextResponse.json({ error: 'No administra plantillas de ese programa.' }, { status: 403 });
  }

  const id = Number.isInteger(b.id) && (b.id as number) > 0 ? (b.id as number) : null;
  const companyId = b.companyId == null ? null : Number(b.companyId);
  if (companyId !== null && !allowedCompanies.includes(companyId)) {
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
        if (!current) return null;
        // The template as it is now must also be the user's: same program rule as for the new values.
        const currentAllowed = current.program !== null ? (ctx.byProgram[current.program] ?? []) : ctx.companies;
        if (currentAllowed.length === 0) return 'forbidden';
        if (current.companyId !== null && !currentAllowed.includes(current.companyId)) return null;
      }
      return saveTemplate(pool, {
        id,
        companyId,
        program,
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
    if (savedId === 'forbidden') return NextResponse.json({ error: 'No administra plantillas de ese programa.' }, { status: 403 });
    return NextResponse.json({ ok: true, id: savedId });
  } catch (err) {
    if (err instanceof CasesUnavailableError) return NextResponse.json({ error: err.message }, { status: 503 });
    console.error('Error saving a pharmacovigilance template:', err);
    return NextResponse.json({ error: 'No se pudo guardar la plantilla.' }, { status: 500 });
  }
}
