import { filterByText } from './textSearch';

/** Process of the catalog as the form of a phone offers it. */
export type ProcessOption = { value: string; name: string; description?: string; categoryId: string; category: string; blocked: boolean };

/** By any word of the process, its description or its category, without accents or capitals. */
export function searchProcesses(processes: ProcessOption[], query: string): ProcessOption[] {
  return filterByText(processes, query, (p) => [p.name, p.description, p.category]);
}
