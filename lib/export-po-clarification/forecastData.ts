import 'server-only';
import { z } from 'zod';
import type { ConnectionPool } from 'mssql';
import { sql, withMssqlPool } from '../mssqlPool';
import { CLARIFICATION_PROCESS_NAME, itemKey } from './constants';
import { TENDER_STATUSES, type ForecastData } from './forecast';
import { getClarificationViewer, isClarificationWorkspaceInstalled } from './overviewData';

export class ForecastError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

const required = (max: number) => z.string().trim().min(1).max(max);
const nonnegative = z.number().finite().min(0).max(1e12);

export const forecastMutation = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('molecule'),
    id: z.number().int().positive().optional(),
    name: required(150),
    unit: z.enum(['mg', 'g', 'kg', 'ml', 'l', 'units']),
    inventory: nonnegative,
    inProduction: nonnegative,
  }),
  z.object({
    kind: z.literal('item'),
    itemCode: required(100),
    moleculeId: z.number().int().positive(),
    contentPerUnit: z.number().finite().min(0.000001).max(1e10),
  }),
  z.object({
    kind: z.literal('tender'),
    id: z.number().int().positive().optional(),
    version: z.number().int().positive().optional(),
    tenderNumber: required(100),
    customer: required(255),
    country: required(100),
    itemCode: required(100),
    quantity: z.number().finite().min(0.0001).max(1e12),
    month: z.string().regex(/^(20\d{2}|2100)-(0[1-9]|1[0-2])$/),
    status: z.enum(TENDER_STATUSES),
    probability: z.number().finite().min(0).max(100).nullable(),
    linkedRequestId: z.number().int().positive().nullable(),
    notes: z.string().trim().max(1000),
  }),
]);

export type ForecastMutation = z.infer<typeof forecastMutation>;

async function assertEnabled(pool: ConnectionPool) {
  if (!(await isClarificationWorkspaceInstalled(pool))) {
    throw new ForecastError('El pronóstico aún no está habilitado en este ambiente', 403);
  }
}

async function installed(pool: ConnectionPool): Promise<boolean> {
  const r = await pool.request().query<{ n: number }>(`
    SELECT COUNT(*) AS n FROM sys.tables
    WHERE schema_id = SCHEMA_ID(N'dbo')
      AND name IN (N'export_forecast_molecule', N'export_forecast_item', N'export_forecast_tender', N'export_forecast_history')`);
  return Number(r.recordset[0]?.n) === 4;
}

export async function readForecast(email: string): Promise<ForecastData> {
  return withMssqlPool(async (pool) => {
    await assertEnabled(pool);
    const viewer = await getClarificationViewer(pool, email);
    if (!(await installed(pool))) {
      return { installed: false, canEdit: false, molecules: [], items: [], tenders: [], history: [] };
    }
    const molecules = (await pool.request().query('SELECT id, name, unit, inventory, in_production FROM dbo.export_forecast_molecule ORDER BY name')).recordset;
    const items = (await pool.request().query('SELECT item_code, molecule_id, content_per_unit FROM dbo.export_forecast_item ORDER BY item_code')).recordset;
    const tenders = (await pool.request().query('SELECT * FROM dbo.export_forecast_tender ORDER BY forecast_month, id')).recordset;
    const history = (await pool.request().query('SELECT TOP 30 * FROM dbo.export_forecast_history ORDER BY id DESC')).recordset;
    return {
      installed: true,
      canEdit: viewer.canEditForecast,
      molecules: molecules.map((m) => ({
        id: Number(m.id),
        name: m.name,
        unit: m.unit,
        inventory: Number(m.inventory),
        inProduction: Number(m.in_production),
      })),
      items: items.map((i) => ({
        itemCode: i.item_code,
        moleculeId: Number(i.molecule_id),
        contentPerUnit: Number(i.content_per_unit),
      })),
      tenders: tenders.map((t) => ({
        id: Number(t.id),
        tenderNumber: t.tender_number,
        customer: t.customer,
        country: t.country,
        itemCode: t.item_code,
        quantity: Number(t.quantity),
        month: String(t.forecast_month),
        status: t.status,
        probability: t.probability == null ? null : Number(t.probability),
        linkedRequestId: t.linked_request_id == null ? null : Number(t.linked_request_id),
        notes: t.notes,
        version: Number(t.version),
      })),
      history: history.map((h) => ({
        id: Number(h.id),
        entityType: h.entity_type,
        entityId: h.entity_id,
        payload: h.payload,
        changedBy: h.changed_by,
        changedAt: new Date(h.changed_at).toISOString(),
      })),
    };
  });
}

export async function saveForecast(email: string, input: ForecastMutation): Promise<void> {
  await withMssqlPool(async (pool) => {
    await assertEnabled(pool);
    const viewer = await getClarificationViewer(pool, email);
    if (!viewer.canEditForecast) throw new ForecastError('No tiene permiso para modificar el pronóstico', 403);
    if (!(await installed(pool))) throw new ForecastError('Falta instalar el pronóstico en la base de pruebas', 409);

    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const req = () => new sql.Request(tx).input('by', sql.NVarChar(255), email);
      let entityId = '';

      if (input.kind === 'molecule') {
        const duplicate = await req()
          .input('name', sql.NVarChar(150), input.name)
          .input('id', sql.Int, input.id ?? 0)
          .query('SELECT id FROM dbo.export_forecast_molecule WITH (UPDLOCK, HOLDLOCK) WHERE name = @name AND id <> @id');
        if (duplicate.recordset.length) throw new ForecastError('Ya existe una molécula con ese nombre', 409);
        const r = req()
          .input('name', sql.NVarChar(150), input.name)
          .input('unit', sql.NVarChar(20), input.unit)
          .input('inventory', sql.Decimal(18, 4), input.inventory)
          .input('inProduction', sql.Decimal(18, 4), input.inProduction);
        if (input.id) {
          const old = await req()
            .input('id', sql.Int, input.id)
            .query('SELECT unit FROM dbo.export_forecast_molecule WITH (UPDLOCK, HOLDLOCK) WHERE id = @id');
          if (!old.recordset.length) throw new ForecastError('No se encontró la molécula', 404);
          if (old.recordset[0].unit !== input.unit) {
            const mapped = await req()
              .input('id', sql.Int, input.id)
              .query('SELECT TOP 1 item_code FROM dbo.export_forecast_item WHERE molecule_id = @id');
            if (mapped.recordset.length) {
              throw new ForecastError('La unidad no se puede cambiar porque la molécula ya tiene artículos asociados', 409);
            }
          }
          await r.input('id', sql.Int, input.id).query(`
            UPDATE dbo.export_forecast_molecule
            SET name = @name, unit = @unit, inventory = @inventory, in_production = @inProduction,
                updated_by = @by, updated_at = SYSUTCDATETIME()
            WHERE id = @id`);
          entityId = String(input.id);
        } else {
          const created = await r.query(`
            INSERT INTO dbo.export_forecast_molecule (name, unit, inventory, in_production, updated_by)
            OUTPUT INSERTED.id VALUES (@name, @unit, @inventory, @inProduction, @by)`);
          entityId = String(created.recordset[0].id);
        }
      } else if (input.kind === 'item') {
        const code = itemKey(input.itemCode);
        if (!code) throw new ForecastError('Indique el código del artículo', 400);
        const molecule = await req()
          .input('id', sql.Int, input.moleculeId)
          .query('SELECT id FROM dbo.export_forecast_molecule WITH (UPDLOCK, HOLDLOCK) WHERE id = @id');
        if (!molecule.recordset.length) throw new ForecastError('No se encontró la molécula', 404);
        await req()
          .input('code', sql.NVarChar(100), code)
          .input('molecule', sql.Int, input.moleculeId)
          .input('content', sql.Decimal(18, 6), input.contentPerUnit)
          .query(`
            UPDATE dbo.export_forecast_item WITH (UPDLOCK, SERIALIZABLE)
            SET molecule_id = @molecule, content_per_unit = @content, updated_by = @by, updated_at = SYSUTCDATETIME()
            WHERE item_code = @code;
            IF @@ROWCOUNT = 0
              INSERT INTO dbo.export_forecast_item (item_code, molecule_id, content_per_unit, updated_by)
              VALUES (@code, @molecule, @content, @by);`);
        entityId = code;
      } else {
        const code = itemKey(input.itemCode);
        if (!code) throw new ForecastError('Indique el código del artículo', 400);
        if (input.linkedRequestId != null) {
          const linked = await req()
            .input('linked', sql.Int, input.linkedRequestId)
            .input('processName', sql.NVarChar, CLARIFICATION_PROCESS_NAME)
            .query(`
              SELECT TOP 1 rg.id FROM requests_general rg
              INNER JOIN process_category_request_general x ON x.id_request_general = rg.id
              INNER JOIN process_category pc ON pc.id = x.id_process_category
              WHERE rg.id = @linked AND pc.process = @processName AND rg.status_req NOT IN (3, 6)`);
          if (!linked.recordset.length) throw new ForecastError('La aclaración vinculada no existe, está cancelada o es un borrador', 400);
        }
        const duplicate = await req()
          .input('number', sql.NVarChar(100), input.tenderNumber)
          .input('code', sql.NVarChar(100), code)
          .input('month', sql.Char(7), input.month)
          .input('id', sql.Int, input.id ?? 0)
          .query(`
            SELECT id FROM dbo.export_forecast_tender WITH (UPDLOCK, HOLDLOCK)
            WHERE tender_number = @number AND item_code = @code AND forecast_month = @month AND id <> @id`);
        if (duplicate.recordset.length) {
          throw new ForecastError('Ya existe esa licitación para el mismo artículo y mes', 409);
        }
        const r = req()
          .input('number', sql.NVarChar(100), input.tenderNumber)
          .input('customer', sql.NVarChar(255), input.customer)
          .input('country', sql.NVarChar(100), input.country)
          .input('code', sql.NVarChar(100), code)
          .input('quantity', sql.Decimal(18, 4), input.quantity)
          .input('month', sql.Char(7), input.month)
          .input('status', sql.NVarChar(20), input.status)
          .input('probability', sql.Decimal(5, 2), input.probability)
          .input('linked', sql.Int, input.linkedRequestId)
          .input('notes', sql.NVarChar(1000), input.notes);
        if (input.id) {
          const updated = await r
            .input('id', sql.Int, input.id)
            .input('version', sql.Int, input.version ?? 0)
            .query(`
              UPDATE dbo.export_forecast_tender
              SET tender_number = @number, customer = @customer, country = @country, item_code = @code,
                  quantity = @quantity, forecast_month = @month, status = @status, probability = @probability,
                  linked_request_id = @linked, notes = @notes, version = version + 1,
                  updated_by = @by, updated_at = SYSUTCDATETIME()
              OUTPUT INSERTED.id
              WHERE id = @id AND version = @version`);
          if (!updated.recordset.length) {
            throw new ForecastError('Otra persona modificó esta licitación. Cierre el formulario y vuelva a abrirla', 409);
          }
          entityId = String(input.id);
        } else {
          const created = await r.query(`
            INSERT INTO dbo.export_forecast_tender
              (tender_number, customer, country, item_code, quantity, forecast_month, status, probability,
               linked_request_id, notes, updated_by)
            OUTPUT INSERTED.id
            VALUES (@number, @customer, @country, @code, @quantity, @month, @status, @probability,
                    @linked, @notes, @by)`);
          entityId = String(created.recordset[0].id);
        }
      }

      await req()
        .input('type', sql.NVarChar(20), input.kind)
        .input('entity', sql.NVarChar(100), entityId)
        .input('payload', sql.NVarChar(sql.MAX), JSON.stringify(input))
        .query(`
          INSERT INTO dbo.export_forecast_history (entity_type, entity_id, payload, changed_by)
          VALUES (@type, @entity, @payload, @by)`);
      await tx.commit();
    } catch (error) {
      try {
        await tx.rollback();
      } catch {
        // The transaction may already have been rolled back by SQL Server.
      }
      throw error;
    }
  });
}
