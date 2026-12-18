/**
 * BIOMEDICAL ENGINEERING · HIDDEN INVENTORY (2026-12-15; CCAA meeting 2026-12-14). Until the CCAA audit
 * (January–February 2027) OLP must not show an equipment inventory in production: the pumps still belong to PISA and
 * OLP provides the maintenance as a strategic ally. The companies listed in BIOMED_INVENTORY_HIDDEN_COMPANIES (ids,
 * comma separated) do not see the inventory tab and its API answers 404; the forms of the module stay available.
 * Testing does not set it, so the work goes on there.
 */
export function hiddenInventoryCompanies(env: Record<string, string | undefined> = process.env as Record<string, string | undefined>): Set<number> {
  return new Set(
    String(env.BIOMED_INVENTORY_HIDDEN_COMPANIES ?? '')
      .split(',')
      .map((x) => Number(x.trim()))
      .filter((n) => Number.isInteger(n) && n > 0)
  );
}

export function isInventoryHidden(idCompany: number, env?: Record<string, string | undefined>): boolean {
  return hiddenInventoryCompanies(env).has(idCompany);
}
