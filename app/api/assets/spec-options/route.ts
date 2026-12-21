import { NextRequest, NextResponse } from 'next/server';
import { requireAssetsAccess } from '../../../../lib/assets/guard';
import { sql, withMssqlPool } from '../../../../lib/mssqlPool';
import {
  buildDefaultSpecOptions,
  isValidSpecFieldKey,
  normalizeSpecLabel,
  type SpecFieldKey,
  type SpecOptionItem,
  type SpecOptionsByField,
} from '../../../../lib/assets/specOptions';

const MAX_LABEL_LENGTH = 120;

async function tableExists(pool: sql.ConnectionPool): Promise<boolean> {
  const check = await pool
    .request()
    .query(`SELECT OBJECT_ID(N'dbo.asset_spec_option', N'U') AS obj_id`);
  return check.recordset[0]?.obj_id != null;
}

export async function GET() {
  try {
    const auth = await requireAssetsAccess('read');
    if (!auth.ok) return auth.response;

    const data = await withMssqlPool(async (pool) => {
      if (!(await tableExists(pool))) {
        return { options: buildDefaultSpecOptions(), editable: false };
      }

      const res = await pool.request().query(`
        SELECT id, field_key, label, display_order
        FROM dbo.asset_spec_option
        WHERE is_active = 1
        ORDER BY field_key, display_order, id
      `);

      const grouped: SpecOptionsByField = { processor: [], ram: [], storage: [] };
      for (const row of res.recordset) {
        const key = String(row.field_key) as SpecFieldKey;
        if (!isValidSpecFieldKey(key)) continue;
        const item: SpecOptionItem = {
          id: Number(row.id),
          fieldKey: key,
          label: String(row.label),
          displayOrder: Number(row.display_order ?? 0),
        };
        grouped[key].push(item);
      }

      return { options: grouped, editable: true };
    });

    return NextResponse.json(data, { status: 200 });
  } catch (err) {
    console.error('GET /api/assets/spec-options error:', err);
    return NextResponse.json({ error: 'No se pudieron cargar las opciones.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAssetsAccess('write');
    if (!auth.ok) return auth.response;

    const body = await req.json().catch(() => ({}));
    const fieldKey = body?.fieldKey;
    const label = normalizeSpecLabel(body?.label);

    if (!isValidSpecFieldKey(fieldKey)) {
      return NextResponse.json({ error: 'Campo inválido.' }, { status: 400 });
    }
    if (!label) {
      return NextResponse.json({ error: 'Escriba el nombre de la opción.' }, { status: 400 });
    }
    if (label.length > MAX_LABEL_LENGTH) {
      return NextResponse.json(
        { error: `El nombre no puede superar ${MAX_LABEL_LENGTH} caracteres.` },
        { status: 400 }
      );
    }

    const result = await withMssqlPool(async (pool) => {
      if (!(await tableExists(pool))) {
        return { missingTable: true as const };
      }

      const existing = await pool
        .request()
        .input('fieldKey', sql.NVarChar(30), fieldKey)
        .input('label', sql.NVarChar(MAX_LABEL_LENGTH), label)
        .query(`
          SELECT TOP 1 id, is_active
          FROM dbo.asset_spec_option
          WHERE field_key = @fieldKey AND UPPER(LTRIM(RTRIM(label))) = @label
        `);

      if (existing.recordset.length > 0) {
        const row = existing.recordset[0];
        if (row.is_active) {
          return { duplicate: true as const };
        }
        await pool
          .request()
          .input('id', sql.Int, Number(row.id))
          .input('label', sql.NVarChar(MAX_LABEL_LENGTH), label)
          .query(`
            UPDATE dbo.asset_spec_option
               SET is_active = 1, label = @label, updated_at = SYSUTCDATETIME()
             WHERE id = @id
          `);
        return { id: Number(row.id), fieldKey, label };
      }

      const inserted = await pool
        .request()
        .input('fieldKey', sql.NVarChar(30), fieldKey)
        .input('label', sql.NVarChar(MAX_LABEL_LENGTH), label)
        .query(`
          DECLARE @nextOrder INT = ISNULL((
            SELECT MAX(display_order) + 1 FROM dbo.asset_spec_option WHERE field_key = @fieldKey
          ), 0);
          INSERT INTO dbo.asset_spec_option (field_key, label, display_order, is_active)
          OUTPUT INSERTED.id, INSERTED.display_order
          VALUES (@fieldKey, @label, @nextOrder, 1);
        `);

      return {
        id: Number(inserted.recordset[0].id),
        fieldKey,
        label,
        displayOrder: Number(inserted.recordset[0].display_order),
      };
    });

    if ('missingTable' in result) {
      return NextResponse.json(
        { error: 'El catálogo aún no está habilitado en base de datos.' },
        { status: 503 }
      );
    }
    if ('duplicate' in result) {
      return NextResponse.json({ error: 'Esa opción ya existe en la lista.' }, { status: 409 });
    }

    return NextResponse.json({ item: result }, { status: 201 });
  } catch (err) {
    console.error('POST /api/assets/spec-options error:', err);
    return NextResponse.json({ error: 'No se pudo agregar la opción.' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const auth = await requireAssetsAccess('write');
    if (!auth.ok) return auth.response;

    const body = await req.json().catch(() => ({}));
    const id = Number(body?.id);
    const label = normalizeSpecLabel(body?.label);

    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'Identificador inválido.' }, { status: 400 });
    }
    if (!label) {
      return NextResponse.json({ error: 'Escriba el nombre de la opción.' }, { status: 400 });
    }
    if (label.length > MAX_LABEL_LENGTH) {
      return NextResponse.json(
        { error: `El nombre no puede superar ${MAX_LABEL_LENGTH} caracteres.` },
        { status: 400 }
      );
    }

    const result = await withMssqlPool(async (pool) => {
      if (!(await tableExists(pool))) {
        return { missingTable: true as const };
      }

      const current = await pool
        .request()
        .input('id', sql.Int, id)
        .query(`SELECT TOP 1 id, field_key FROM dbo.asset_spec_option WHERE id = @id AND is_active = 1`);

      if (current.recordset.length === 0) {
        return { notFound: true as const };
      }

      const fieldKey = String(current.recordset[0].field_key);
      const dup = await pool
        .request()
        .input('fieldKey', sql.NVarChar(30), fieldKey)
        .input('label', sql.NVarChar(MAX_LABEL_LENGTH), label)
        .input('id', sql.Int, id)
        .query(`
          SELECT TOP 1 id FROM dbo.asset_spec_option
          WHERE field_key = @fieldKey AND UPPER(LTRIM(RTRIM(label))) = @label AND id <> @id AND is_active = 1
        `);

      if (dup.recordset.length > 0) {
        return { duplicate: true as const };
      }

      await pool
        .request()
        .input('id', sql.Int, id)
        .input('label', sql.NVarChar(MAX_LABEL_LENGTH), label)
        .query(`
          UPDATE dbo.asset_spec_option
             SET label = @label, updated_at = SYSUTCDATETIME()
           WHERE id = @id
        `);

      return { id, fieldKey, label };
    });

    if ('missingTable' in result) {
      return NextResponse.json(
        { error: 'El catálogo aún no está habilitado en base de datos.' },
        { status: 503 }
      );
    }
    if ('notFound' in result) {
      return NextResponse.json({ error: 'Opción no encontrada.' }, { status: 404 });
    }
    if ('duplicate' in result) {
      return NextResponse.json({ error: 'Ya existe otra opción con ese nombre.' }, { status: 409 });
    }

    return NextResponse.json({ item: result }, { status: 200 });
  } catch (err) {
    console.error('PUT /api/assets/spec-options error:', err);
    return NextResponse.json({ error: 'No se pudo actualizar la opción.' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAssetsAccess('write');
    if (!auth.ok) return auth.response;

    const { searchParams } = new URL(req.url);
    const idParam = searchParams.get('id');
    const body = idParam ? {} : await req.json().catch(() => ({}));
    const id = Number(idParam ?? body?.id);

    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'Identificador inválido.' }, { status: 400 });
    }

    const result = await withMssqlPool(async (pool) => {
      if (!(await tableExists(pool))) {
        return { missingTable: true as const };
      }

      const res = await pool
        .request()
        .input('id', sql.Int, id)
        .query(`
          UPDATE dbo.asset_spec_option
             SET is_active = 0, updated_at = SYSUTCDATETIME()
           WHERE id = @id AND is_active = 1
        `);

      return { deleted: (res.rowsAffected[0] ?? 0) > 0 };
    });

    if ('missingTable' in result) {
      return NextResponse.json(
        { error: 'El catálogo aún no está habilitado en base de datos.' },
        { status: 503 }
      );
    }
    if (!result.deleted) {
      return NextResponse.json({ error: 'Opción no encontrada.' }, { status: 404 });
    }

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    console.error('DELETE /api/assets/spec-options error:', err);
    return NextResponse.json({ error: 'No se pudo eliminar la opción.' }, { status: 500 });
  }
}
