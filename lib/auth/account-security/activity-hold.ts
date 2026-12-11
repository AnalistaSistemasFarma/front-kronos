/**
 * Activity hold (browser): long tasks with no keyboard or mouse input, such as recording a
 * meeting (up to 3 h), keep the session alive while they run. The idle guard treats an active
 * hold as activity. Always release it (the returned function) when the task ends.
 */
const holds = new Set<symbol>();

export function holdSessionActivity(): () => void {
  const id = Symbol('activity-hold');
  holds.add(id);
  return () => {
    holds.delete(id);
  };
}

export function hasActivityHold(): boolean {
  return holds.size > 0;
}
