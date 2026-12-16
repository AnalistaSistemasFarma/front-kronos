import { getServerSession } from 'next-auth';
import { NextRequest, NextResponse } from 'next/server';
import { authOptions } from '../../auth/[...nextauth]/route';
import { getCompanyEndpointForUser } from '../../../../lib/health-records/access';
import {
  buildLogLines,
  buildUpdateBody,
  changeLogLines,
  describeChanges,
  getRegistro,
  sanitizeRecord,
  getFieldSizes,
  validarLargos,
} from '../../../../lib/health-records/records';
import {
  notifyChanges,
  notifyObsolete,
  toNotifyWarning,
  type NotifyResult,
} from '../../../../lib/health-records/notifications';
import { sapLogin, sapLogout, sapPatch, SapError } from '../../../../lib/sap/serviceLayer';

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const userName = session.user.name || session.user.email;

    const body = await request.json().catch(() => ({}));
    const companyId = Number(body.companyId);
    const docNum = Number(body.docNum);
    if (!companyId || !docNum) {
      return NextResponse.json({ error: 'Falta companyId o docNum' }, { status: 400 });
    }

    const company = await getCompanyEndpointForUser(session.user.email, companyId, 'write');
    if (!company || !company.endpoint) {
      return NextResponse.json(
        { error: 'No tiene permiso de escritura en esta empresa o no esta configurada' },
        { status: 403 }
      );
    }
    const entity = company.endpoint.healthRecordsEntity!;

    const changes = sanitizeRecord(body.changes ?? {});
    if (Object.keys(changes).length === 0) {
      return NextResponse.json({ error: 'No hay cambios para guardar' }, { status: 400 });
    }

    const sap = await sapLogin({
      baseUrl: company.endpoint.baseUrl,
      username: company.endpoint.username,
      password: company.endpoint.password,
      companyDB: company.endpoint.companyDB,
    });

    try {
      // Largo máximo de cada campo según SAP (varía por empresa: p. ej. Titular
      // es de 20 caracteres en unas bases y de 254 en otras).
      const largoError = validarLargos(
        changes,
        await getFieldSizes(sap, company.endpoint.healthRecordsEntity!)
      );
      if (largoError) {
        return NextResponse.json({ error: largoError }, { status: 400 });
      }

      const before = await getRegistro(sap, entity, docNum);
      const realChanges = describeChanges(before, changes);
      if (realChanges.length === 0) {
        return NextResponse.json({ error: 'No hay cambios para guardar' }, { status: 400 });
      }

      // Change and log go in the same PATCH: the record is never modified
      // without its old -> new log rows (same log table SAPSEND uses).
      const comentario = String(body.comentario ?? '').trim();
      const logLines = buildLogLines(userName, [...changeLogLines(realChanges), comentario]);
      await sapPatch(
        sap,
        `${entity}(${docNum})`,
        buildUpdateBody(changes, company.endpoint.healthRecordsLogCollection, logLines)
      );

      const after = { ...before, ...changes };
      const ctx = { companyId, companyName: company.companyName };
      const results: NotifyResult[] = [await notifyChanges(ctx, after, realChanges)];

      const becameObsolete = realChanges.some(
        (c) =>
          c.field === 'U_Obsoleto' &&
          c.oldValue.toUpperCase() !== 'SI' &&
          c.newValue.toUpperCase() === 'SI'
      );
      if (becameObsolete) results.push(await notifyObsolete(ctx, after));

      return NextResponse.json({
        ok: true,
        docNum,
        companyId,
        notifyWarning: toNotifyWarning(...results),
      });
    } finally {
      await sapLogout(sap);
    }
  } catch (error) {
    if (error instanceof SapError) {
      return NextResponse.json({ error: error.message, detail: error.detail }, { status: error.status });
    }
    console.error('Error editando registro sanitario:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
