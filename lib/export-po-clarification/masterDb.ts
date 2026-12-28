import 'server-only';
import type sqlTypes from 'mssql';
import { sql } from '../mssqlPool';
import { customerKey, type MasterRow } from './master';

/**
 * Customer–product master in SQL (table export_customer_product, script
 * prisma/manual/2026-12-28-export-clarification-automation-*.sql). Loading a new DATOS sheet replaces
 * the whole master in one transaction, so the list always matches the last workbook uploaded.
 */

type Pool = sqlTypes.ConnectionPool;

export class MasterUnavailableError extends Error {
  constructor() {
    super('El maestro cliente-producto aún no está instalado (falta correr su script SQL).');
    this.name = 'MasterUnavailableError';
  }
}

function isMissingTable(err: unknown): boolean {
  const n = (err as { number?: number; originalError?: { info?: { number?: number } } })?.number
    ?? (err as { originalError?: { info?: { number?: number } } })?.originalError?.info?.number;
  return n === 208;
}

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isMissingTable(err)) throw new MasterUnavailableError();
    throw err;
  }
}

type RawRow = {
  customer_name: string;
  item_code: string;
  product_name: string | null;
  presentation: string | null;
  incoterm: string | null;
  country: string | null;
  holder: string | null;
  units_per_box: number | null;
  marking: string | null;
  destination: string | null;
  selectivity: string | null;
  dex_status: string | null;
};

const toRow = (r: RawRow): MasterRow => ({
  customerName: r.customer_name,
  itemCode: r.item_code,
  productName: r.product_name ?? '',
  presentation: r.presentation ?? '',
  incoterm: r.incoterm ?? '',
  country: r.country ?? '',
  holder: r.holder ?? '',
  unitsPerBox: r.units_per_box != null ? Number(r.units_per_box) : null,
  marking: r.marking ?? '',
  destination: r.destination ?? '',
  selectivity: r.selectivity ?? '',
  dexStatus: r.dex_status ?? '',
});

const SELECT = `SELECT customer_name, item_code, product_name, presentation, incoterm, country, holder,
  units_per_box, marking, destination, selectivity, dex_status FROM dbo.export_customer_product`;

/** Every row (the master is small: one row per customer and item). */
export async function loadMaster(pool: Pool): Promise<MasterRow[]> {
  return guard(async () => (await pool.request().query<RawRow>(`${SELECT} ORDER BY customer_name, item_code`)).recordset.map(toRow));
}

/** Rows of one item code (several when the same item is sold to more than one customer). */
export async function masterRowsForItem(pool: Pool, itemCode: string): Promise<MasterRow[]> {
  return guard(async () =>
    (await pool.request().input('item', sql.NVarChar(100), itemCode).query<RawRow>(`${SELECT} WHERE item_code = @item`)).recordset.map(toRow)
  );
}

export async function masterSummary(pool: Pool): Promise<{ rows: number; customers: number; loadedAt: string | null; loadedBy: string | null }> {
  return guard(async () => {
    const r = await pool.request().query<{ total_rows: number; customers: number; loaded_at: Date | null; loaded_by: string | null }>(`
      SELECT COUNT(*) AS total_rows, COUNT(DISTINCT customer_key) AS customers, MAX(loaded_at) AS loaded_at,
        (SELECT TOP 1 loaded_by FROM dbo.export_customer_product ORDER BY loaded_at DESC) AS loaded_by
      FROM dbo.export_customer_product`);
    const x = r.recordset[0];
    return { rows: x.total_rows, customers: x.customers, loadedAt: x.loaded_at ? new Date(x.loaded_at).toISOString() : null, loadedBy: x.loaded_by };
  });
}

/** Replaces the whole master with the rows of the uploaded sheet (all or nothing). */
export async function replaceMaster(pool: Pool, rows: MasterRow[], loadedBy: string): Promise<number> {
  return guard(async () => {
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await new sql.Request(tx).query('DELETE FROM dbo.export_customer_product');
      for (const r of rows) {
        await new sql.Request(tx)
          .input('customer_name', sql.NVarChar(255), r.customerName.slice(0, 255))
          .input('customer_key', sql.NVarChar(255), customerKey(r.customerName).slice(0, 255))
          .input('item_code', sql.NVarChar(100), r.itemCode.slice(0, 100))
          .input('product_name', sql.NVarChar(400), r.productName.slice(0, 400) || null)
          .input('presentation', sql.NVarChar(150), r.presentation.slice(0, 150) || null)
          .input('incoterm', sql.NVarChar(20), r.incoterm.slice(0, 20) || null)
          .input('country', sql.NVarChar(100), r.country.slice(0, 100) || null)
          .input('holder', sql.NVarChar(150), r.holder.slice(0, 150) || null)
          .input('units_per_box', sql.Decimal(18, 4), r.unitsPerBox)
          .input('marking', sql.NVarChar(150), r.marking.slice(0, 150) || null)
          .input('destination', sql.NVarChar(400), r.destination.slice(0, 400) || null)
          .input('selectivity', sql.NVarChar(60), r.selectivity.slice(0, 60) || null)
          .input('dex_status', sql.NVarChar(60), r.dexStatus.slice(0, 60) || null)
          .input('loaded_by', sql.NVarChar(255), loadedBy.slice(0, 255))
          .query(`
            INSERT INTO dbo.export_customer_product (customer_name, customer_key, item_code, product_name, presentation,
              incoterm, country, holder, units_per_box, marking, destination, selectivity, dex_status, loaded_by)
            VALUES (@customer_name, @customer_key, @item_code, @product_name, @presentation, @incoterm, @country, @holder,
              @units_per_box, @marking, @destination, @selectivity, @dex_status, @loaded_by)`);
      }
      await tx.commit();
      return rows.length;
    } catch (err) {
      await tx.rollback();
      throw err;
    }
  });
}
