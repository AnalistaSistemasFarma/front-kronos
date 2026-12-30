import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../auth/[...nextauth]/route';
import { sql, withMssqlPool } from '../../../../lib/mssqlPool';
import { authorizeRequestAction } from '../../../../lib/requests-general/requestActor';
import { buildCronFromPreset, SCHEDULE_PRESETS, CUSTOM_CRON_KEY } from '../../../../lib/scheduler/presets';

export const dynamic = 'force-dynamic';

const ONCE_PRESET = 'once';
const RESOLVED_STATUS_ID = 2;
const ALLOWED_PRESETS = new Set([
  ONCE_PRESET,
  ...SCHEDULE_PRESETS.map((p) => p.value).filter((value) => value !== CUSTOM_CRON_KEY),
]);
const BOGOTA_OFFSET = '-05:00';

const ACTIVE_JOB_FILTER = `
  job_type = N'create_general_request'
  AND active = 1
  AND TRY_CAST(CASE WHEN ISJSON(payload) = 1 THEN JSON_VALUE(payload, '$.source_request_id') END AS INT) = @id_request
`;

async function requireSession() {
  const session = await getServerSession(authOptions);
  return session?.user?.email ? session : null;
}

function parseRequestId(value) {
  const id = Number.parseInt(String(value ?? ''), 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// Reading needs a role on the request; scheduling and cancelling need the same permission as resolving it.
const READ_ACTION = { kind: 'note' };
const MANAGE_ACTION = { kind: 'update', status: RESOLVED_STATUS_ID, processCategory: null };

async function refuseWithoutPermission(requestId, action) {
  const actor = await withMssqlPool((pool) => authorizeRequestAction(pool, { requestId, action }));
  return actor.ok ? null : NextResponse.json({ error: actor.error }, { status: actor.status });
}

async function findActiveJob(pool, requestId) {
  const result = await pool
    .request()
    .input('id_request', sql.Int, requestId)
    .query(`
      SELECT TOP 1 id, name, payload, cron_expression, next_run_date, last_run_date, last_status
      FROM scheduled_job
      WHERE ${ACTIVE_JOB_FILTER}
      ORDER BY id DESC
    `);
  return result.recordset[0] ?? null;
}

function toScheduleResponse(job) {
  if (!job) return null;
  let payload = {};
  try {
    payload = job.payload ? JSON.parse(job.payload) : {};
  } catch {
    payload = {};
  }
  return {
    id: job.id,
    subject: payload.subject ?? job.name,
    preset: payload.run_once ? ONCE_PRESET : (payload.preset ?? null),
    cronExpression: job.cron_expression,
    nextRunDate: job.next_run_date,
    lastRunDate: job.last_run_date,
    lastStatus: job.last_status,
  };
}

export async function GET(req) {
  try {
    if (!(await requireSession())) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }
    const requestId = parseRequestId(new URL(req.url).searchParams.get('id'));
    if (!requestId) {
      return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 });
    }
    const refusal = await refuseWithoutPermission(requestId, READ_ACTION);
    if (refusal) return refusal;
    const job = await withMssqlPool((pool) => findActiveJob(pool, requestId));
    return NextResponse.json({ schedule: toScheduleResponse(job) }, { status: 200 });
  } catch (err) {
    console.error('[GET /api/requests-general/follow-up-schedule] Error:', err);
    return NextResponse.json({ error: 'Error consultando la programación' }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const session = await requireSession();
    if (!session) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const requestId = parseRequestId(body?.requestId);
    const firstDate = String(body?.firstDate ?? '');
    const time = String(body?.time ?? '07:00');
    const preset = String(body?.preset ?? '');

    if (!requestId) {
      return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(firstDate) || !/^\d{2}:\d{2}$/.test(time)) {
      return NextResponse.json({ error: 'Fecha u hora inválida' }, { status: 400 });
    }
    if (!ALLOWED_PRESETS.has(preset)) {
      return NextResponse.json({ error: 'Frecuencia inválida' }, { status: 400 });
    }

    const refusal = await refuseWithoutPermission(requestId, MANAGE_ACTION);
    if (refusal) return refusal;

    const firstRun = new Date(`${firstDate}T${time}:00${BOGOTA_OFFSET}`);
    if (Number.isNaN(firstRun.getTime())) {
      return NextResponse.json({ error: 'Fecha u hora inválida' }, { status: 400 });
    }
    if (firstRun.getTime() <= Date.now()) {
      return NextResponse.json(
        { error: 'La fecha de la nueva solicitud debe ser futura' },
        { status: 400 }
      );
    }

    const [hour, minute] = time.split(':').map((part) => Number.parseInt(part, 10));
    const [, month, day] = firstDate.split('-').map((part) => Number.parseInt(part, 10));
    const cron =
      preset === ONCE_PRESET
        ? `${minute} ${hour} ${day} ${month} *`
        : buildCronFromPreset(preset, firstDate, time);
    if (!cron) {
      return NextResponse.json({ error: 'No se pudo armar la programación' }, { status: 400 });
    }

    const outcome = await withMssqlPool(async (pool) => {
      const sourceResult = await pool
        .request()
        .input('id_request', sql.Int, requestId)
        .query(`
          SELECT TOP 1 rg.id, rg.id_company, rg.subject_request, rg.description, rg.status_req,
                 pc.id AS id_process, pc.allows_follow_up_schedule
          FROM requests_general rg
          INNER JOIN process_category_request_general pcrg ON pcrg.id_request_general = rg.id
          INNER JOIN process_category pc ON pc.id = pcrg.id_process_category
          WHERE rg.id = @id_request
        `);
      const source = sourceResult.recordset[0];
      if (!source) return { status: 404, error: 'La solicitud no existe' };
      if (!source.allows_follow_up_schedule) {
        return { status: 400, error: 'Este proceso no permite programar una nueva solicitud' };
      }
      if (Number(source.status_req) !== RESOLVED_STATUS_ID) {
        return { status: 400, error: 'Solo se puede programar desde una solicitud resuelta' };
      }

      const defaultSubject = `Renovación – ${source.subject_request ?? 'Solicitud'} (origen #${requestId})`;
      const subject = (String(body?.subject ?? '').trim() || defaultSubject).slice(0, 255);
      const description = (
        `Solicitud programada al resolver la solicitud #${requestId}.\n\n${source.description ?? ''}`
      )
        .trim()
        .slice(0, 1000);

      const payload = JSON.stringify({
        company: Number(source.id_company),
        process: Number(source.id_process),
        subject,
        descripcion: description,
        preset: preset === ONCE_PRESET ? null : preset,
        run_once: preset === ONCE_PRESET,
        source_request_id: requestId,
      });

      const existing = await findActiveJob(pool, requestId);
      const jobRequest = pool
        .request()
        .input('name', sql.NVarChar(255), subject)
        .input('payload', sql.NVarChar(sql.MAX), payload)
        .input('cron_expression', sql.NVarChar(100), cron)
        .input('next_run_date', sql.DateTime, firstRun);

      if (existing) {
        await jobRequest.input('id', sql.Int, existing.id).query(`
          UPDATE scheduled_job
          SET name = @name, payload = @payload, cron_expression = @cron_expression,
              next_run_date = @next_run_date
          WHERE id = @id
        `);
        return { status: 200, id: existing.id };
      }

      const inserted = await jobRequest
        .input('created_by', sql.NVarChar(1000), session.user.email)
        .query(`
          INSERT INTO scheduled_job
            (name, job_type, payload, cron_expression, next_run_date, active, source_module, created_by)
          OUTPUT INSERTED.id
          VALUES
            (@name, N'create_general_request', @payload, @cron_expression, @next_run_date, 1,
             N'request-follow-up', @created_by)
        `);
      return { status: 201, id: inserted.recordset[0].id };
    });

    if (outcome.error) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    }
    return NextResponse.json(
      { id: outcome.id, nextRunDate: firstRun },
      { status: outcome.status }
    );
  } catch (err) {
    console.error('[POST /api/requests-general/follow-up-schedule] Error:', err);
    return NextResponse.json({ error: 'Error guardando la programación' }, { status: 500 });
  }
}

export async function DELETE(req) {
  try {
    if (!(await requireSession())) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }
    const requestId = parseRequestId(new URL(req.url).searchParams.get('id'));
    if (!requestId) {
      return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 });
    }
    const refusal = await refuseWithoutPermission(requestId, MANAGE_ACTION);
    if (refusal) return refusal;
    const result = await withMssqlPool((pool) =>
      pool
        .request()
        .input('id_request', sql.Int, requestId)
        .query(`UPDATE scheduled_job SET active = 0 WHERE ${ACTIVE_JOB_FILTER}`)
    );
    return NextResponse.json({ deactivated: result.rowsAffected[0] ?? 0 }, { status: 200 });
  } catch (err) {
    console.error('[DELETE /api/requests-general/follow-up-schedule] Error:', err);
    return NextResponse.json({ error: 'Error cancelando la programación' }, { status: 500 });
  }
}
