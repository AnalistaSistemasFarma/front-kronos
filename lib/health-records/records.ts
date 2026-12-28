import { sapGet, sapGetAll, sapPost, sapPatch, sapDelete, type SapSession } from '../sap/serviceLayer';
import type { CompanySapEndpoint } from './access';
import { AUTO_LOG_PREFIX, DATE_FIELDS, FIELD_LABELS } from './fields';
import { SAP_HEALTH_RECORD_LOG_FIELDS as LOG } from './sap-contract';
import { brandText } from '../brand/config';

/**
 * Logica de negocio de registros sanitarios (UDO de SAP B1), compartida por las
 * rutas de creacion individual y cargue masivo. Todo server-side.
 */

/** Campos U_* permitidos del registro (whitelist; se ignora cualquier otro). */
export const HEALTH_RECORD_FIELDS = [
  'U_Referencia',
  'U_Descripcion',
  'U_Fecha_Creacion',
  'U_Fecha_Actualizacion',
  'U_Pais',
  'U_Titular',
  'U_Fabricante',
  'U_Registro_Sanitario',
  'U_Fecha_Vencimiento',
  'U_Codigo_CUM',
  'U_Codigo_IUM',
  'U_Vida_Util',
  'U_Estado_Entrada',
  'U_Estado_Comercializacion',
  'U_Obsoleto',
  'U_SEND_Link',
] as const;

export type HealthRecordInput = Partial<Record<(typeof HEALTH_RECORD_FIELDS)[number], string>>;

/** Escapa comillas simples para literales OData. */
export function escapeOData(value: string): string {
  return value.replace(/'/g, "''");
}

/** Toma solo los campos permitidos, como strings recortados. Descarta vacios. */
export function sanitizeRecord(input: Record<string, unknown>): HealthRecordInput {
  const out: HealthRecordInput = {};
  for (const field of HEALTH_RECORD_FIELDS) {
    const raw = input[field];
    if (raw === undefined || raw === null) continue;
    const value = String(raw).trim();
    if (value === '') continue;
    out[field] = value;
  }
  return out;
}

/** Fecha de hoy en formato YYYY-MM-DD (para el log). */
function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * ¿Ya existe el registro sanitario para ESE MISMO producto (Referencia)?
 * Regla de negocio: un mismo RS PUEDE repetirse en productos distintos (p. ej.
 * varias presentaciones/concentraciones comparten registro). Solo es duplicado
 * cuando ya existe la pareja (Referencia + Registro Sanitario).
 */
export async function registroExiste(
  session: SapSession,
  entity: string,
  referencia: string,
  registroSanitario: string
): Promise<boolean> {
  const filter = encodeURIComponent(
    `U_Referencia eq '${escapeOData(referencia)}' and U_Registro_Sanitario eq '${escapeOData(registroSanitario)}'`
  );
  const data = await sapGet<{ value?: unknown[] }>(
    session,
    `${entity}?$filter=${filter}&$select=DocEntry,U_Referencia,U_Registro_Sanitario`
  );
  return (data.value?.length ?? 0) > 0;
}

/**
 * ¿Existe el articulo (maestra de articulos de SAP, OITM) con ese ItemCode?
 * Se valida antes de asignarle un registro sanitario: no debe crearse un RS
 * para un articulo que no existe en SAP.
 */
export async function articuloExiste(session: SapSession, itemCode: string): Promise<boolean> {
  const filter = encodeURIComponent(`ItemCode eq '${escapeOData(itemCode)}'`);
  const data = await sapGet<{ value?: unknown[] }>(
    session,
    `Items?$filter=${filter}&$select=ItemCode&$top=1`
  );
  return (data.value?.length ?? 0) > 0;
}

/**
 * Devuelve el nombre (ItemName) del articulo con ese ItemCode, o null si no
 * existe en SAP. Se usa en el cargue masivo para, ademas de validar que el
 * articulo exista, completar U_Descripcion (que la plantilla no trae).
 */
export async function getArticuloNombre(session: SapSession, itemCode: string): Promise<string | null> {
  const filter = encodeURIComponent(`ItemCode eq '${escapeOData(itemCode)}'`);
  const data = await sapGet<{ value?: { ItemName?: string }[] }>(
    session,
    `Items?$filter=${filter}&$select=ItemCode,ItemName&$top=1`
  );
  const item = data.value?.[0];
  if (!item) return null;
  return (item.ItemName ?? '').trim();
}

/** Elimina un registro sanitario por su clave (DocEntry). */
export async function eliminarRegistro(
  session: SapSession,
  entity: string,
  docEntry: number
): Promise<void> {
  await sapDelete(session, `${entity}(${docEntry})`);
}

/**
 * Tamaños máximos (EditSize) de los campos de texto del UDO de registros
 * sanitarios (solo db_Alpha; los db_Memo no tienen tope), leídos de la
 * metadata de SAP (UserFieldsMD). Sirve para validar
 * el largo ANTES de crear (así la simulación detecta "valor demasiado largo"
 * sin tener que intentar el POST). Devuelve un mapa { U_Campo: maxLargo }.
 */
export async function getFieldSizes(
  session: SapSession,
  udoCode: string
): Promise<Record<string, number>> {
  const sizes: Record<string, number> = {};
  try {
    const udo = await sapGet<{ TableName?: string }>(
      session,
      `UserObjectsMD('${udoCode}')?$select=TableName`
    );
    const table = udo?.TableName;
    if (!table) return sizes;
    const data = await sapGet<{ value?: { Name: string; Type: string; EditSize: number }[] }>(
      session,
      `UserFieldsMD?$filter=TableName eq '@${table}'&$select=Name,Type,EditSize&$top=200`
    );
    for (const f of data.value ?? []) {
      // Solo los alfanuméricos (db_Alpha) tienen tope real en SAP. Los memo
      // (db_Memo, p. ej. U_SEND_Link con SubType st_Link) no tienen límite: su
      // EditSize (254) es solo el tamaño de pantalla, así que no se registran.
      if (f.Type === 'db_Alpha') sizes[`U_${f.Name}`] = f.EditSize;
    }
  } catch {
    // Si no se puede leer la metadata, no se valida el largo (no bloquea).
  }
  return sizes;
}

/**
 * Valida el largo de los campos de texto contra su tamaño en SAP (EditSize).
 * Devuelve un mensaje claro con el primer campo que se pasa, o null si todo
 * cabe. Así no se trunca ni falla el POST/PATCH con un 400 críptico de SAP.
 */
export function validarLargos(
  record: HealthRecordInput,
  sizes: Record<string, number>
): string | null {
  const rec = record as Record<string, string | undefined>;
  for (const [field, max] of Object.entries(sizes)) {
    const len = rec[field]?.length ?? 0;
    if (max > 0 && len > max) {
      const label = FIELD_LABELS[field] ?? field;
      return `El campo "${label}" admite máximo ${max} caracteres en SAP para esta empresa (tiene ${len}). Abrévielo antes de guardar.`;
    }
  }
  return null;
}

/**
 * Normaliza un nombre para comparar variantes: sin tildes/diacríticos, en
 * mayúsculas, con espacios colapsados. Así "LABORATORIOS LA SANTÉ S.A." y
 * "LABORATORIOS LA SANTE S.A." se consideran el mismo nombre.
 */
export function normalizeName(value: string): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Indexa los valores DISTINTOS ya existentes de ciertos campos de nombre
 * (p. ej. U_Titular, U_Fabricante) por su forma normalizada, para detectar en
 * el cargue variantes por tildes/mayúsculas/espacios que fragmentan reportes.
 * Devuelve { campo: Map<normalizado, Set<valorCrudoExistente>> }.
 */
export async function getNombresExistentes(
  session: SapSession,
  entity: string,
  fields: string[]
): Promise<Record<string, Map<string, Set<string>>>> {
  const out: Record<string, Map<string, Set<string>>> = {};
  for (const f of fields) out[f] = new Map();
  try {
    const rows = await sapGetAll<Record<string, unknown>>(
      session,
      `${entity}?$select=${fields.join(',')}`,
      { pageSize: 500, cap: 20000 }
    );
    for (const r of rows) {
      for (const f of fields) {
        const raw = r[f];
        if (typeof raw !== 'string' || !raw.trim()) continue;
        const norm = normalizeName(raw);
        if (!out[f].has(norm)) out[f].set(norm, new Set());
        out[f].get(norm)!.add(raw.trim());
      }
    }
  } catch {
    // Si no se puede leer, no se generan advertencias (no bloquea).
  }
  return out;
}

/** Log line rows for the UDO log collection (same shape SAPSEND writes). */
export type HealthRecordLogLine = Record<(typeof LOG)[keyof typeof LOG], string>;

/** Builds log rows from one or more comments; blank comments are dropped. */
export function buildLogLines(
  userName: string,
  comments: string | string[],
  date: string = today()
): HealthRecordLogLine[] {
  return (Array.isArray(comments) ? comments : [comments])
    .map((c) => (c ?? '').trim())
    .filter(Boolean)
    .map((c) => ({ [LOG.date]: date, [LOG.userName]: userName, [LOG.comment]: c }) as HealthRecordLogLine);
}

/**
 * Builds ONE PATCH body with the field changes plus the new log rows, so the
 * change and its log are saved atomically (SAPSEND also saves both in a single
 * PATCH). Without B1S-ReplaceCollectionsOnPatch the SL appends the new rows.
 */
export function buildUpdateBody(
  changes: HealthRecordInput,
  logCollection: string | null,
  logLines: HealthRecordLogLine[]
): Record<string, unknown> {
  const body: Record<string, unknown> = { ...changes };
  if (logCollection && logLines.length > 0) body[logCollection] = logLines;
  return body;
}

/**
 * Appends rows to the record's log collection (UDO child table in SAP, the
 * same log SAPSEND reads and writes).
 */
export async function agregarLog(
  session: SapSession,
  entity: string,
  logCollection: string,
  docNum: number,
  userName: string,
  comentarios: string | string[]
): Promise<void> {
  const lines = buildLogLines(userName, comentarios);
  if (lines.length === 0) return;
  await sapPatch(session, `${entity}(${docNum})`, { [logCollection]: lines });
}

export async function getRegistro(
  session: SapSession,
  entity: string,
  docNum: number
): Promise<Record<string, unknown>> {
  return sapGet<Record<string, unknown>>(session, `${entity}(${docNum})`);
}

export interface RecordChange {
  field: string;
  label: string;
  oldValue: string;
  newValue: string;
}

/** Valor comparable: string recortado; las fechas de SAP vienen con hora. */
function comparable(field: string, value: unknown): string {
  const s = value == null ? '' : String(value).trim();
  return DATE_FIELDS.includes(field) ? s.slice(0, 10) : s;
}

export function describeChanges(
  before: Record<string, unknown>,
  changes: HealthRecordInput
): RecordChange[] {
  const out: RecordChange[] = [];
  for (const [field, value] of Object.entries(changes)) {
    const oldValue = comparable(field, before[field]);
    const newValue = comparable(field, value);
    if (oldValue === newValue) continue;
    out.push({ field, label: FIELD_LABELS[field] ?? field, oldValue, newValue });
  }
  return out;
}

export function changeLogLines(changes: RecordChange[]): string[] {
  return changes.map(
    (c) =>
      `${AUTO_LOG_PREFIX} "${c.label}". Nuevo valor: "${c.newValue}". Valor anterior: "${c.oldValue}".`
  );
}

/**
 * Crea un registro sanitario (POST) y, si hay colección de logs configurada,
 * agrega la primera linea de bitacora. Devuelve el DocNum creado.
 */
export async function crearRegistro(
  session: SapSession,
  endpoint: CompanySapEndpoint,
  record: HealthRecordInput,
  userName: string,
  comentario: string
): Promise<number> {
  const entity = endpoint.healthRecordsEntity!;
  const created = await sapPost<{ DocNum?: number }>(session, entity, record);
  const docNum = created?.DocNum;

  if (docNum != null && endpoint.healthRecordsLogCollection) {
    await agregarLog(
      session,
      entity,
      endpoint.healthRecordsLogCollection,
      docNum,
      userName,
      comentario || brandText('Creado desde SynerLink')
    );
  }

  return docNum ?? -1;
}
