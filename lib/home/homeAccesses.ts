/**
 * Home page on phones (2026-12-28): which accesses go in «Lo que más usa» and what the search finds. PURE module.
 */
import { usageScore } from '../process/processUsage';

export interface HomeAccess {
  id_subprocess: number;
  subprocess: string;
  subprocess_url?: string;
}
export interface HomeModule<A extends HomeAccess = HomeAccess> {
  id_process: number;
  process: string;
  subprocesses: A[];
}
export interface HomeHit<M extends HomeModule = HomeModule> {
  module: M;
  access: M['subprocesses'][number];
}

export const MOST_USED_LIMIT = 4;
/** With so little, everything is open and there is no search. */
const SMALL_MODULES = 3;
const SMALL_ACCESSES = 8;
/** They have their own tab in the bottom bar. */
const IN_TAB_BAR = new Set(['/process/chat', '/process/proyectos', '/process/correo']);

const pathOf = (url: string | undefined) => (url ?? '').split(/[?#]/)[0].replace(/\/+$/, '');

export function isSmallHome(modules: readonly HomeModule[]): boolean {
  return modules.length <= SMALL_MODULES && modules.reduce((n, m) => n + m.subprocesses.length, 0) <= SMALL_ACCESSES;
}

/** The accesses the person opens most (only from the usual minimum of openings), without the ones of the bar. */
export function mostUsed<M extends HomeModule>(modules: readonly M[], scoreOf: (idSubprocess: number) => number | undefined): HomeHit<M>[] {
  return modules
    .flatMap((module) => module.subprocesses.map((access) => ({ module, access, score: usageScore(scoreOf(access.id_subprocess)) })))
    .filter((x) => x.score > 0 && !IN_TAB_BAR.has(pathOf(x.access.subprocess_url)))
    .sort((a, b) => b.score - a.score)
    .slice(0, MOST_USED_LIMIT)
    .map(({ module, access }) => ({ module, access }));
}

/** One character out for each one in, so a position in the folded text is the same in the original. */
export function foldText(text: string): string {
  return Array.from(text.normalize('NFC'), (c) => c.normalize('NFD').charAt(0).toLowerCase()).join('');
}

/** Accesses that contain every word, in their name or in their module; the matches in the name go first. */
export function searchAccesses<M extends HomeModule>(modules: readonly M[], query: string): HomeHit<M>[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const byName: HomeHit<M>[] = [];
  const byModule: HomeHit<M>[] = [];
  for (const group of modules) {
    const moduleName = foldText(group.process);
    for (const access of group.subprocesses) {
      const name = foldText(access.subprocess);
      if (words.every((w) => name.includes(w))) byName.push({ module: group, access });
      else if (words.every((w) => name.includes(w) || moduleName.includes(w))) byModule.push({ module: group, access });
    }
  }
  return [...byName, ...byModule];
}

/** The name in three parts around the first word found; null when it is not in the name. */
export function highlight(name: string, query: string): [string, string, string] | null {
  const word = foldText(query).split(/\s+/).find(Boolean);
  const text = name.normalize('NFC');
  const at = word ? foldText(text).indexOf(word) : -1;
  return at < 0 || !word ? null : [text.slice(0, at), text.slice(at, at + word.length), text.slice(at + word.length)];
}
