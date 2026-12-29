/** departments table of each SAPSEND, read on 2026-12-29. Most companies share this list. */

const SAPSEND_DEPARTMENTS: ReadonlyArray<{ id: number; name: string }> = [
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

/** Companies whose SAPSEND uses other departments: only the ids that differ. 2 = Laboratorios Ryan, 3 = One Latam Pharma. */
const COMPANY_DEPARTMENTS: Readonly<Record<number, ReadonlyArray<{ id: number; name: string }>>> = {
  2: [
    { id: 14, name: 'CONTROL DE CALIDAD' },
    { id: 15, name: 'GERENCIA TECNICA' },
    { id: 16, name: 'PLANEACION' },
    { id: 17, name: 'MICROBIOLOGIA' },
    { id: 18, name: 'VALIDACIONES' },
    { id: 19, name: 'CARTERA' },
    { id: 20, name: 'INVESTIGACIÓN + DESARROLLO' },
    { id: 21, name: 'DATA ANALISIS' },
    { id: 22, name: 'ABOGADOS' },
  ],
  3: [{ id: 19, name: 'COMERCIO EXTERIOR E INTERIOR' }],
};

const namesOf = (list: ReadonlyArray<{ id: number; name: string }>) => list.map((d) => [String(d.id), d.name] as const);
const COMMON = new Map(namesOf(SAPSEND_DEPARTMENTS));
const BY_COMPANY = new Map(
  Object.entries(COMPANY_DEPARTMENTS).map(([company, own]) => [Number(company), new Map([...COMMON, ...namesOf(own)])])
);
const names = (companyId: number) => BY_COMPANY.get(companyId) ?? COMMON;

export function sapsendDepartmentName(id: unknown, companyId: number): string | null {
  return names(companyId).get(String(id ?? '').trim()) ?? null;
}

export function isSapsendDepartment(id: number, companyId: number): boolean {
  return names(companyId).has(String(id));
}

export function sapsendDepartmentsByName(companyId: number): { id: number; name: string }[] {
  return [...names(companyId)].map(([id, name]) => ({ id: Number(id), name })).sort((a, b) => a.name.localeCompare(b.name, 'es'));
}
