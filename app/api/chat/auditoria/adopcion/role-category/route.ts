import { NextRequest } from "next/server";
import { canAuditAgents, getAuditScope } from "../../../../../../lib/chat/audit-access";
import { badRequest, jsonNoStore, readJsonBody, rejectOversizedBody, serverError, unauthorized } from "../../../../../../lib/chat/http";
import { resolveAuditSessionUser } from "../../../../../../lib/agent-audit/step-up";
import { RoleCategoryError, saveRoleCategory } from "../../../../../../lib/agent-audit/hiring-db";
import { parseRoleCategoryInput } from "../../../../../../lib/agent-audit/role-category";

export const dynamic = "force-dynamic";

/**
 * ROLE CATALOG of the agent audit (staff type per role, requested by Nicolás Rivera 2026-12-03).
 *   POST { companyKey: "<KEY>" | "*", role: "<role>", category: "office" | "plant" | "quality_lab" | "field_sales" | null }
 * Same session + audit permission as the hiring view; the company must be in the user's audit scope ('*' =
 * administration only). category null removes the override (back to the default rule).
 */
export async function POST(request: NextRequest) {
  try {
    const user = await resolveAuditSessionUser();
    if (!user) return unauthorized();
    if (!(await canAuditAgents(user.email)))
      return jsonNoStore({ error: "La auditoría de agentes está reservada a la administración." }, { status: 403 });
    const tooLarge = rejectOversizedBody(request);
    if (tooLarge) return tooLarge;
    const parsed = parseRoleCategoryInput(await readJsonBody(request));
    if (!parsed.ok) return badRequest(parsed.error);
    const scope = await getAuditScope(user.email);
    try {
      await saveRoleCategory(scope, parsed.value, user.email);
    } catch (e) {
      if (e instanceof RoleCategoryError) return jsonNoStore({ error: e.message }, { status: e.status });
      throw e;
    }
    return jsonNoStore({ ok: true });
  } catch (error) {
    return serverError("POST /api/chat/auditoria/adopcion/role-category", error);
  }
}
