/** Life record and maintenance constants (phase 3, 2026-11-23). No dependencies: also used in the browser. */

/** Activity names of the biomedical forms (stored values in biomed_formato, shown to the user). */
export const NEW_EQUIPMENT_INSPECTION_ACTIVITY = 'Inspección de equipos biomédicos nuevos';
export const LIFE_RECORD_ACTIVITY = 'Elaboración y actualización de hojas de vida';
export const EQUIPMENT_RELEASE_ACTIVITY = 'Liberación de equipos';

export const MAINTENANCE_KINDS = ['preventive', 'corrective', 'metrological'] as const;
export type MaintenanceKind = (typeof MAINTENANCE_KINDS)[number];
export const MAINTENANCE_KIND_LABELS: Record<MaintenanceKind, string> = { preventive: 'Preventivo', corrective: 'Correctivo', metrological: 'Metrológico' };
/**
 * Kinds offered for NEW maintenance (2026-12-15, CCAA meeting): the metrological tests are part of the maintenance
 * routine; recording them apart would audit OLP as a calibration lab. Old metrological records keep their label.
 */
export const SELECTABLE_MAINTENANCE_KINDS = ['preventive', 'corrective'] as const satisfies readonly MaintenanceKind[];

export const CHECK_RESULTS = ['ok', 'not_ok', 'na'] as const;
export type CheckResult = (typeof CHECK_RESULTS)[number];
export const CHECK_RESULT_LABELS: Record<CheckResult, string> = { ok: 'OK', not_ok: 'No OK', na: 'N/A' };
/** Suggested checklist (items can be removed or added in each maintenance). */
export const SUGGESTED_CHECKLIST = ['Estado físico', 'Pantalla', 'Cableado', 'Batería', 'Alarmas', 'Limpieza y desinfección'] as const;
export const MAX_CHECKLIST_ITEMS = 40;

export interface ChecklistItem {
  item: string;
  result: CheckResult;
  note: string | null;
}

/** Actions recorded in the equipment history by the life record (stored in biomed_equipo_evento). */
export const LIFE_RECORD_ACTIONS = {
  lifeRecord: 'life_record',
  maintenance: 'maintenance',
  maintenanceVoided: 'maintenance_voided',
  maintenanceScheduled: 'maintenance_scheduled',
  release: 'release',
} as const;

/** Labels of the equipment history actions (the older inventory actions keep their stored values). */
export const HISTORY_ACTION_LABELS: Record<string, string> = {
  'alta': 'Ingreso al inventario',
  'edicion': 'Edición de datos',
  'cambio_serial': 'Cambio de serial',
  'distribuir': 'Distribuido',
  'devolver': 'Devuelto por el cliente',
  'faltante': 'Marcado faltante',
  'danado': 'Marcado dañado',
  'reintegrar': 'Reintegrado',
  'articulo_sap': 'Artículo de SAP',
  'carga': 'Ingreso por cargue masivo',
  'carga_cambio': 'Actualizado por cargue masivo',
  [LIFE_RECORD_ACTIONS.lifeRecord]: 'Hoja de vida actualizada',
  [LIFE_RECORD_ACTIONS.maintenance]: 'Mantenimiento',
  [LIFE_RECORD_ACTIONS.maintenanceVoided]: 'Mantenimiento anulado',
  [LIFE_RECORD_ACTIONS.maintenanceScheduled]: 'Mantenimiento programado',
  [LIFE_RECORD_ACTIONS.release]: 'Liberado tras acondicionamiento',
  staff_delivery_act: 'Acta de entrega a especialista (FR-001)',
  customer_delivery_act: 'Acta de entrega o inventario (FR-002)',
  technical_visit: 'Visita técnica (FR-010)',
};
export const historyActionLabel = (action: string) => HISTORY_ACTION_LABELS[action] ?? action.replace(/_/g, ' ');
