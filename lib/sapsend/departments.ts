
export const SAPSEND_DEPARTMENTS: ReadonlyArray<{ id: number; name: string }> = [
  { id: 1, name: 'ADMINISTRACIÓN' },
  { id: 2, name: 'CONTABILIDAD Y FINANZAS' },
  { id: 3, name: 'DIRECCIÓN TÉCNICA' },
  { id: 4, name: 'GARANTÍA DE CALIDAD' },
  { id: 5, name: 'GERENCIA' },
  { id: 6, name: 'LOGÍSTICA' },
  { id: 7, name: 'MANTENIMIENTO' },
  { id: 8, name: 'COMERCIAL' },
  { id: 9, name: 'PRODUCCIÓN' },
  { id: 10, name: 'SISTEMAS 🖥️' },
  { id: 11, name: 'TALENTO HUMANO' },
  { id: 12, name: 'MANTENIMIENTO - PRODUCCION' },
  { id: 13, name: 'ABASTECIMIENTO Y COMEX' },
  { id: 14, name: 'CARTERA' },
  { id: 15, name: 'ABOGADOS' },
  { id: 16, name: 'DATA ANALISIS' },
  { id: 17, name: 'TESORERIA' },
  { id: 18, name: 'FINALES DE LINEA' },
  { id: 19, name: 'OFICIAL DE CUMPLIMIENTO' },
];

const NAMES = new Map(SAPSEND_DEPARTMENTS.map((d) => [String(d.id), d.name]));

export function sapsendDepartmentName(id: unknown): string | null {
  return NAMES.get(String(id ?? '').trim()) ?? null;
}

export function isSapsendDepartment(id: number): boolean {
  return NAMES.has(String(id));
}

export const SAPSEND_DEPARTMENTS_BY_NAME = [...SAPSEND_DEPARTMENTS].sort((a, b) => a.name.localeCompare(b.name, 'es'));
