import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../../../../lib/prisma';
import { NO_STORE, readJsonBody, serverError } from '../../../../../../lib/chat/http';
import { guardProject, notFoundProject } from '../../../../../../lib/chat/projects-guard';
import { cronogramaDelProyecto } from '../../../../../../lib/proyectos/cronograma';
import { exportBrandLogo } from '../../../../../../lib/proyectos/export-logo';
import { scheduleDtoOf, scheduleSelect, scheduleTasksByProject } from '../../../../../../lib/proyectos/schedule';
import { buildScheduleExportModel, parseScheduleExportRequest, scheduleFileName } from '../../../../../../lib/proyectos/schedule-export';
import { buildScheduleWorkbook } from '../../../../../../lib/proyectos/schedule-export-xlsx';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Excel of ONE project's schedule (2026-12-10).
 *
 *   POST /api/proyectos/[id]/cronograma/export   { groupByResponsible }
 *
 * Same gate as GET /api/proyectos/[id]/cronograma: any member (an archived project, only its
 * owner). The server rebuilds the schedule for the person (lib/proyectos/cronograma.ts); the
 * client only says how the screen groups the tasks. Brand: the project's company, GSS by default.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const guard = await guardProject(id, { allowArchived: true });
    if ('response' in guard) return guard.response;

    const req = parseScheduleExportRequest(await readJsonBody(request));
    const row = await prisma.chatProject.findUnique({
      where: { id_project: guard.project.idProject },
      select: { ...scheduleSelect, name: true, company: { select: { company: true } } },
    });
    if (!row) return notFoundProject();

    const cronograma = await cronogramaDelProyecto(guard.user, guard.project);
    const tasks = (await scheduleTasksByProject([guard.project.idProject])).get(guard.project.idProject) ?? [];
    const model = buildScheduleExportModel(cronograma, {
      projectName: row.name,
      companyName: row.company.company.trim(),
      schedule: scheduleDtoOf(row, tasks, cronograma.hoy),
      generatedAt: new Date(),
      viewerEmail: guard.user.email,
      groupByResponsible: req.groupByResponsible,
    });
    const xlsx = await buildScheduleWorkbook(model, await exportBrandLogo(model.brand.theme));
    return new NextResponse(new Uint8Array(xlsx), {
      headers: {
        ...NO_STORE,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${scheduleFileName(model)}"`,
      },
    });
  } catch (error) {
    return serverError('POST /api/proyectos/[id]/cronograma/export', error);
  }
}
