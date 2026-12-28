import { filterByText } from './textSearch';

/** Process of the catalog as the form of a phone offers it. */
export type ProcessOption = { value: string; name: string; description?: string; categoryId: string; category: string; blocked: boolean };

/** By any word of the process, its description or its category, without accents or capitals. */
export function searchProcesses(processes: ProcessOption[], query: string): ProcessOption[] {
  return filterByText(processes, query, (p) => [p.name, p.description, p.category]);
}

/** Processes the person used the most in this company, the most recent first when they tie. */
export function frequentProcesses(processes: ProcessOption[], requests: { id_company: number; id_category: number; process: string }[], companyId: string, max = 4): ProcessOption[] {
  const uses = new Map<string, number>();
  for (const r of requests) {
    if (String(r.id_company) !== companyId) continue;
    const key = `${r.id_category}|${r.process}`;
    uses.set(key, (uses.get(key) ?? 0) + 1);
  }
  const byKey = new Map(processes.map((p) => [`${p.categoryId}|${p.name}`, p]));
  return [...uses]
    .sort((a, b) => b[1] - a[1])
    .flatMap(([key]) => byKey.get(key) ?? [])
    .slice(0, max);
}
