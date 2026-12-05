/**
 * Status label as shown in the working panel (2026-12-04, Nicolás msg 47334): no icons besides the
 * robot, so leading emoji that some bridges put in their labels («🔍 Consultando SAP…») are dropped.
 */
export function plainStatusLabel(label: string | null | undefined): string | null {
  if (!label) return null;
  const text = label.replace(/^[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D\s]+/u, '').trim();
  return text || null;
}
