import { SgcError } from '../sgc/errors';
import type { BiomedAccess } from './access';
import type { BiomedDb, InvActor } from './inventario';
import type { SheetColumn, SheetRow } from './sheetImport';

/**
 * BIOMEDICAL ENGINEERING · SPARE PARTS AND SUPPLIES (2026-11-26; meeting of Nicolás Rivera with Juan Mora on
 * 2026-11-23: «tenemos un inventario de repuestos e insumos en un Excel; mejor separado de los equipos y dispositivos»).
 * Until it can be kept in SAP, SynerLink knows the stock: inputs, outputs (linked to the equipment where the part was
 * used, for traceability) and adjustments with a reason. Movements are never deleted or changed.
 */

export const SPARE_PART_KINDS = ['spare_part', 'supply'] as const;
export type SparePartKind = (typeof SPARE_PART_KINDS)[number];
export const SPARE_PART_KIND_LABELS: Record<SparePartKind, string> = { spare_part: 'Repuesto', supply: 'Insumo' };
export const MOVEMENT_KINDS = ['in', 'out', 'adjustment'] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];
export const MOVEMENT_KIND_LABELS: Record<MovementKind, string> = { in: 'Entrada', out: 'Salida', adjustment: 'Ajuste' };

export interface SparePartDto {
  id: number;
  kind: SparePartKind;
  code: string | null;
  name: string;
  unit: string;
  compatibleModel: string | null;
  location: string | null;
  stock: number;
  minStock: number | null;
  belowMin: boolean;
  itemCodeSap: string | null;
  active: boolean;
}

export interface SparePartMovementDto {
  id: number;
  kind: MovementKind;
  quantity: number;
  resultingStock: number;
  equipment: string | null;
  reference: string | null;
  notes: string | null;
  actor: string;
  at: string;
}

const lower = (s: string) => s.trim().toLowerCase();
const toNumber = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const text = (v: unknown, label: string, max: number, required = false): string | null => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  if (!s) {
    if (required) throw new SgcError(`Escriba ${label}.`, 400);
    return null;
  }
  if (s.length > max) throw new SgcError(`${label[0]!.toUpperCase()}${label.slice(1)}: máximo ${max} caracteres.`, 400);
  return s;
};
const parseQuantity = (v: unknown, label = 'la cantidad', allowZero = false): number => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0) || Math.round(n * 100) !== n * 100) throw new SgcError(`Escriba ${label} (mayor que cero, hasta 2 decimales).`, 400);
  return n;
};

function assertCanUse(access: BiomedAccess) {
  if (!access.canUse) throw new SgcError('Sin acceso a Ingeniería biomédica.', 403);
}

type SparePartRow = NonNullable<Awaited<ReturnType<BiomedDb['biomedSparePart']['findFirst']>>>;
export function toSparePartDto(r: SparePartRow): SparePartDto {
  const stock = Number(r.stock);
  const min = toNumber(r.min_stock);
  return {
    id: r.id_biomed_spare_part,
    kind: r.kind as SparePartKind,
    code: r.code,
    name: r.name,
    unit: r.unit,
    compatibleModel: r.compatible_model,
    location: r.location,
    stock,
    minStock: min,
    belowMin: min !== null && stock <= min,
    itemCodeSap: r.item_code_sap,
    active: r.active,
  };
}

export async function listSpareParts(db: BiomedDb, access: BiomedAccess, f: { kind?: string | null; q?: string | null } = {}): Promise<SparePartDto[]> {
  assertCanUse(access);
  const q = (f.q ?? '').trim().slice(0, 100);
  const rows = await db.biomedSparePart.findMany({
    where: {
      id_company: access.idCompany,
      ...(f.kind && (SPARE_PART_KINDS as readonly string[]).includes(f.kind) ? { kind: f.kind } : {}),
      ...(q ? { OR: [{ name: { contains: q } }, { code: { contains: q } }, { compatible_model: { contains: q } }] } : {}),
    },
    orderBy: [{ active: 'desc' }, { name: 'asc' }],
    take: 2000,
  });
  return rows.map(toSparePartDto);
}

/** Validates and normalizes the data of a spare part (shared by the form and the Excel load). */
export function validateSparePartInput(input: Record<string, unknown>) {
  const kind = String(input.kind ?? '') as SparePartKind;
  if (!SPARE_PART_KINDS.includes(kind)) throw new SgcError('Elija si es repuesto o insumo.', 400);
  const data = {
    kind,
    code: text(input.code, 'el código', 50),
    name: text(input.name, 'el nombre', 200, true)!,
    unit: text(input.unit, 'la unidad', 30) ?? 'unidad',
    compatible_model: text(input.compatibleModel, 'el modelo compatible', 150),
    location: text(input.location, 'la ubicación', 100),
    min_stock: input.minStock === null || input.minStock === undefined || input.minStock === '' ? null : parseQuantity(input.minStock, 'el mínimo', true),
    item_code_sap: text(input.itemCodeSap, 'el artículo de SAP', 50),
    active: input.active !== false,
  };
  const initial = input.initialStock === undefined || input.initialStock === null || input.initialStock === '' ? 0 : parseQuantity(input.initialStock, 'la existencia inicial', true);
  return { data, initial };
}

/** Creates or edits a spare part's data (not its stock: that only changes with movements). */
export async function saveSparePart(db: BiomedDb, access: BiomedAccess, input: Record<string, unknown>, actor: InvActor, ownTransaction = true) {
  assertCanUse(access);
  const { data, initial } = validateSparePartInput(input);
  const email = lower(actor.email);
  const id = input.id === undefined || input.id === null ? null : Number(input.id);
  if (id) {
    const prev = await db.biomedSparePart.findFirst({ where: { id_biomed_spare_part: id, id_company: access.idCompany } });
    if (!prev) throw new SgcError('Repuesto no encontrado.', 404);
    await db.biomedSparePart.update({ where: { id_biomed_spare_part: id }, data: { ...data, updated_by: email, updated_at: new Date() } });
    return { id };
  }
  const create = async (tx: BiomedDb) => {
    const row = await tx.biomedSparePart.create({ data: { id_company: access.idCompany, ...data, stock: initial, created_by: email } });
    if (initial > 0) {
      await tx.biomedSparePartMovement.create({
        data: { id_company: access.idCompany, id_biomed_spare_part: row.id_biomed_spare_part, kind: 'in', quantity: initial, resulting_stock: initial, notes: 'Existencia inicial', actor_email: email },
      });
    }
    return row;
  };
  const created = ownTransaction ? await db.$transaction(async (tx) => create(tx as unknown as BiomedDb)) : await create(db);
  return { id: created.id_biomed_spare_part };
}

/**
 * Movement: in (adds), out (subtracts; never leaves negative stock; can be linked to the equipment where it was used) or
 * adjustment (sets the counted stock; requires a reason). Concurrency: the update requires the stock that was read.
 */
export async function moveSparePart(db: BiomedDb, access: BiomedAccess, sparePartId: number, input: Record<string, unknown>, actor: InvActor) {
  assertCanUse(access);
  const kind = String(input.kind ?? '') as MovementKind;
  if (!MOVEMENT_KINDS.includes(kind)) throw new SgcError('Elija entrada, salida o ajuste.', 400);
  const part = Number.isInteger(sparePartId) ? await db.biomedSparePart.findFirst({ where: { id_biomed_spare_part: sparePartId, id_company: access.idCompany } }) : null;
  if (!part) throw new SgcError('Repuesto no encontrado.', 404);
  if (!part.active) throw new SgcError('El repuesto está inactivo.', 409);
  const current = Number(part.stock);
  const quantity = parseQuantity(input.quantity, kind === 'adjustment' ? 'la existencia contada' : 'la cantidad', kind === 'adjustment');
  const notes = text(input.notes, 'la observación', 1000);
  if (kind === 'adjustment' && (!notes || notes.length < 5)) throw new SgcError('Escriba el motivo del ajuste (queda en el historial).', 400);
  const next = kind === 'in' ? current + quantity : kind === 'out' ? current - quantity : quantity;
  if (next < 0) throw new SgcError(`No hay existencia suficiente: quedan ${current} ${part.unit}.`, 409);
  let equipmentId: number | null = null;
  if (kind === 'out' && input.equipmentId !== undefined && input.equipmentId !== null && input.equipmentId !== '') {
    const eq = await db.biomedEquipo.findFirst({ where: { id_biomed_equipo: Number(input.equipmentId), id_company: access.idCompany }, select: { id_biomed_equipo: true } });
    if (!eq) throw new SgcError('Equipo no encontrado.', 404);
    equipmentId = eq.id_biomed_equipo;
  }
  const email = lower(actor.email);
  const delta = kind === 'adjustment' ? next - current : kind === 'in' ? quantity : -quantity;
  await db.$transaction(async (tx) => {
    const upd = await tx.biomedSparePart.updateMany({ where: { id_biomed_spare_part: part.id_biomed_spare_part, stock: part.stock }, data: { stock: next, updated_by: email, updated_at: new Date() } });
    if (upd.count !== 1) throw new SgcError('La existencia cambió mientras tanto: vuelva a intentarlo.', 409);
    await tx.biomedSparePartMovement.create({
      data: {
        id_company: access.idCompany,
        id_biomed_spare_part: part.id_biomed_spare_part,
        kind,
        quantity: Math.abs(delta),
        resulting_stock: next,
        equipment_id: equipmentId,
        reference: text(input.reference, 'la referencia', 100),
        notes,
        actor_email: email,
      },
    });
  });
  return { stock: next };
}

export async function sparePartMovements(db: BiomedDb, access: BiomedAccess, sparePartId: number): Promise<{ sparePart: SparePartDto; movements: SparePartMovementDto[] }> {
  assertCanUse(access);
  const part = await db.biomedSparePart.findFirst({ where: { id_biomed_spare_part: sparePartId, id_company: access.idCompany } });
  if (!part) throw new SgcError('Repuesto no encontrado.', 404);
  const rows = await db.biomedSparePartMovement.findMany({ where: { id_company: access.idCompany, id_biomed_spare_part: sparePartId }, orderBy: { id_biomed_spare_part_movement: 'desc' }, take: 300 });
  const equipmentIds = [...new Set(rows.map((m) => m.equipment_id).filter((x): x is number => x !== null))];
  const equipment = equipmentIds.length
    ? new Map((await db.biomedEquipo.findMany({ where: { id_biomed_equipo: { in: equipmentIds } }, select: { id_biomed_equipo: true, serie: true, equipo: true } })).map((e) => [e.id_biomed_equipo, e]))
    : new Map<number, { serie: string; equipo: string }>();
  return {
    sparePart: toSparePartDto(part),
    movements: rows.map((m) => {
      const eq = m.equipment_id ? equipment.get(m.equipment_id) : undefined;
      return {
        id: m.id_biomed_spare_part_movement,
        kind: m.kind as MovementKind,
        quantity: Number(m.quantity),
        resultingStock: Number(m.resulting_stock),
        equipment: m.equipment_id ? (eq ? `${eq.equipo} · ${eq.serie}` : `#${m.equipment_id}`) : null,
        reference: m.reference,
        notes: m.notes,
        actor: m.actor_email,
        at: m.created_at.toISOString(),
      };
    }),
  };
}

// ── Bulk load from Excel (2026-11-30) ──────────────────────────────────────

export type SparePartColumn = 'kind' | 'code' | 'name' | 'unit' | 'compatibleModel' | 'location' | 'initialStock' | 'minStock' | 'itemCodeSap';
export const SPARE_PART_COLUMNS: SheetColumn<SparePartColumn>[] = [
  { key: 'kind', header: 'TIPO', required: true, help: 'Repuesto o Insumo.', width: 12 },
  { key: 'code', header: 'CODIGO', aliases: ['CÓDIGO', 'REFERENCIA'], required: false, help: 'Código o referencia. Si ya existe, la fila ACTUALIZA ese repuesto.', width: 16 },
  { key: 'name', header: 'NOMBRE', aliases: ['DESCRIPCION', 'DESCRIPCIÓN'], required: true, help: 'Nombre del repuesto o insumo.', width: 40 },
  { key: 'unit', header: 'UNIDAD', required: false, help: 'Unidad de medida (por defecto unidad).', width: 12 },
  { key: 'compatibleModel', header: 'MODELO COMPATIBLE', required: false, help: 'Modelo de equipo en el que se usa.', width: 24 },
  { key: 'location', header: 'UBICACION', aliases: ['UBICACIÓN'], required: false, help: 'Dónde se guarda.', width: 18 },
  { key: 'initialStock', header: 'EXISTENCIA INICIAL', aliases: ['EXISTENCIA', 'CANTIDAD'], required: false, help: 'Solo para repuestos nuevos: queda como entrada inicial. En los que ya existen no cambia la existencia.', width: 18 },
  { key: 'minStock', header: 'EXISTENCIA MINIMA', aliases: ['EXISTENCIA MÍNIMA', 'MINIMO', 'MÍNIMO'], required: false, help: 'Cantidad mínima para el aviso.', width: 18 },
  { key: 'itemCodeSap', header: 'ARTICULO SAP', aliases: ['ARTÍCULO SAP', 'ITEMCODE'], required: false, help: 'Código del artículo en SAP, si existe.', width: 16 },
];
export const SPARE_PARTS_TEMPLATE_NAME = 'plantilla-repuestos-insumos.xlsx';

export interface SparePartImportResult {
  read: number;
  created: number;
  updated: number;
  errors: { row: number; name: string | null; reason: string }[];
  applied?: boolean;
}

const kindFromSheet = (s: string): SparePartKind | null => {
  const k = s.trim().toLowerCase();
  if (k.startsWith('repuesto') || k === 'spare_part') return 'spare_part';
  if (k.startsWith('insumo') || k === 'supply') return 'supply';
  return null;
};

/**
 * Simulates (or applies, all or nothing) an Excel of spare parts: a row whose code already exists updates its data
 * (never its stock); a new row is created with its initial stock as the first input movement.
 */
export async function importSpareParts(db: BiomedDb, access: BiomedAccess, rows: SheetRow<SparePartColumn>[], apply: boolean, actor: InvActor): Promise<SparePartImportResult> {
  assertCanUse(access);
  const existing = await db.biomedSparePart.findMany({ where: { id_company: access.idCompany, code: { not: null } }, select: { id_biomed_spare_part: true, code: true } });
  const byCode = new Map(existing.map((e) => [e.code!.toLowerCase(), e.id_biomed_spare_part]));
  const errors: SparePartImportResult['errors'] = [];
  const seen = new Map<string, number>();
  const toCreate: Record<string, unknown>[] = [];
  const toUpdate: { id: number; input: Record<string, unknown> }[] = [];
  for (const r of rows) {
    const v = r.values;
    const kind = kindFromSheet(v.kind);
    if (!kind) {
      errors.push({ row: r.row, name: v.name || null, reason: 'Tipo inválido: escriba Repuesto o Insumo.' });
      continue;
    }
    const input: Record<string, unknown> = {
      kind,
      code: v.code || null,
      name: v.name,
      unit: v.unit || null,
      compatibleModel: v.compatibleModel || null,
      location: v.location || null,
      minStock: v.minStock || null,
      itemCodeSap: v.itemCodeSap || null,
      initialStock: v.initialStock || null,
    };
    const code = v.code.trim().toLowerCase();
    if (code) {
      if (seen.has(code)) {
        errors.push({ row: r.row, name: v.name || null, reason: `Código repetido (también en la fila ${seen.get(code)}).` });
        continue;
      }
      seen.set(code, r.row);
    }
    try {
      // Validates with the same rules as the form (without writing).
      validateSparePartInput(input);
    } catch (e) {
      errors.push({ row: r.row, name: v.name || null, reason: (e as Error).message });
      continue;
    }
    const id = code ? byCode.get(code) : undefined;
    if (id) toUpdate.push({ id, input: { ...input, initialStock: null } });
    else toCreate.push(input);
  }
  const result: SparePartImportResult = { read: rows.length, created: toCreate.length, updated: toUpdate.length, errors: errors.slice(0, 200) };
  if (!apply) return result;
  if (errors.length) throw new SgcError(`El archivo tiene ${errors.length} fila(s) con error: corríjalas y vuelva a simular.`, 400);
  await db.$transaction(
    async (tx) => {
      const t = tx as unknown as BiomedDb;
      for (const u of toUpdate) await saveSparePart(t, access, { ...u.input, id: u.id }, actor, false);
      for (const c of toCreate) await saveSparePart(t, access, c, actor, false);
    },
    { timeout: 120_000, maxWait: 10_000 }
  );
  return { ...result, applied: true };
}
