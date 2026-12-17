import { NextRequest } from "next/server";
import { canAuditAgents, getAuditScope } from "../../../../../../lib/chat/audit-access";
import { jsonNoStore, serverError, unauthorized } from "../../../../../../lib/chat/http";
import { resolveAuditSessionUser } from "../../../../../../lib/agent-audit/step-up";
import { readHiring } from "../../../../../../lib/agent-audit/hiring-db";

export const dynamic = "force-dynamic";

/**
 * GROUP HIRING VS AI (agent audit, requested by Nicolás Rivera 2026-11-30).
 *   GET ?empresa=<id>&refrescar=1
 * Session + audit permission, trimmed to the user's audit scope. Read-only (SAP Service Layer GET + KRONOSDB
 * SELECT + HR base). `refrescar=1` re-reads the sources (administration only); otherwise cached for hours.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await resolveAuditSessionUser();
    if (!user) return unauthorized();
    if (!(await canAuditAgents(user.email)))
      return jsonNoStore({ error: "La auditoría de agentes está reservada a la administración." }, { status: 403 });
    const scope = await getAuditScope(user.email);
    const q = request.nextUrl.searchParams;
    const n = Number(q.get("empresa"));
    const companyId = Number.isInteger(n) && n > 0 ? n : null;
    const force = q.get("refrescar") === "1" && scope.all;
    return jsonNoStore(await readHiring(scope, companyId, force));
  } catch (error) {
    return serverError("GET /api/chat/auditoria/adopcion/hiring", error);
  }
}
