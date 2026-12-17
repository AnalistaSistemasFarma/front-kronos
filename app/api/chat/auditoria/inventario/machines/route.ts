import { NextRequest, NextResponse } from "next/server";
import {
  canAuditAgents,
  getAuditScope,
} from "../../../../../../lib/chat/audit-access";
import { badRequest, jsonNoStore, NO_STORE, serverError, unauthorized } from "../../../../../../lib/chat/http";
import { resolveAuditSessionUser } from "../../../../../../lib/agent-audit/step-up";
import { isCollectorRequest } from "../../../../../../lib/agent-audit/collector-auth";
import {
  MachinesValidationError,
  parseMachinesPayload,
} from "../../../../../../lib/agent-audit/machines";
import {
  MachinesUnavailableError,
  readLatestMachines,
  saveMachineSnapshots,
} from "../../../../../../lib/agent-audit/machines-db";

export const dynamic = "force-dynamic";

/**
 * AGENT AUDIT -> INVENTORY -> MACHINES (fleet Macs, agents per Mac, capacity).
 *   GET  -> session + agent audit with full scope (it shows the whole fleet).
 *   POST -> ONLY the collector (inventory collector key), see
 *           scripts/agent-inventory/machine_metrics.py.
 */
const MAX_BODY_BYTES = 1024 * 1024;

export async function GET() {
  try {
    const user = await resolveAuditSessionUser();
    if (!user) return unauthorized();
    if (
      !(await canAuditAgents(user.email)) ||
      !(await getAuditScope(user.email)).all
    ) {
      return jsonNoStore(
        {
          error:
            "La vista de máquinas de la flota es solo para la administración.",
        },
        { status: 403 },
      );
    }
    try {
      return jsonNoStore(await readLatestMachines());
    } catch (e) {
      if (e instanceof MachinesUnavailableError)
        return jsonNoStore({ error: e.message }, { status: 503 });
      throw e;
    }
  } catch (error) {
    return serverError("GET /api/chat/auditoria/inventario/machines", error);
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!isCollectorRequest(request)) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: NO_STORE },
      );
    }
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
      return jsonNoStore({ error: "Payload too large." }, { status: 413 });
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return badRequest("Invalid JSON body.");
    }
    let payload;
    try {
      payload = parseMachinesPayload(body);
    } catch (e) {
      if (e instanceof MachinesValidationError) return badRequest(e.message);
      throw e;
    }
    try {
      return jsonNoStore({
        ok: true,
        ...(await saveMachineSnapshots(payload)),
      });
    } catch (e) {
      if (e instanceof MachinesUnavailableError)
        return jsonNoStore({ error: e.message }, { status: 503 });
      throw e;
    }
  } catch (error) {
    return serverError("POST /api/chat/auditoria/inventario/machines", error);
  }
}
