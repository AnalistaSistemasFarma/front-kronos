/**
 * Display label of a workflow TASK status (2026-12-09, Nicolás Rivera: AU-0003).
 * Status 1 is shared with requests and is called «Abierto» in status_case; for a task the person picks
 * «En progreso», so the screens must show «En progreso» after the change. Requests keep «Abierto».
 */
export function taskStatusLabel(status: string | null | undefined): string {
  const value = String(status ?? '').trim();
  return value.toLowerCase() === 'abierto' ? 'En progreso' : value;
}
