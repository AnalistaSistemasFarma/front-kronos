import { NextRequest } from "next/server";
import { canAuditAgents, getAuditScope } from "../../../../../lib/chat/audit-access";
import { badRequest, jsonNoStore, serverError, unauthorized } from "../../../../../lib/chat/http";
import { authenticateAgent } from "../../../../../lib/chat/agent-auth";
import { resolveAuditSessionUser } from "../../../../../lib/agent-audit/step-up";
import { isCollectorRequest } from "../../../../../lib/agent-audit/collector-auth";
import {
  findActiveAgentByCode,
  readInjectionRegistry,
  recordInjectionFinding,
  setInjectionFindingStatus,
} from "../../../../../lib/agent-audit/injection-db";
import {
  InjectionValidationError,
  MAX_INJECTION_BODY_BYTES,
  parseInjectionReport,
  parseStatusChange,
} from "../../../../../lib/agent-audit/injection-rules";

export const dynamic = "force-dynamic";

/**
 * Prompt-injection source registry (fleet-wide).
 *   POST  → agent key (the agent is the key's agent) or collector key (agentCode in the body).
 *   GET   → agent key, collector key, or admin session with step-up: open sources aggregated.
 *   PATCH → admin session with step-up only: mark findings handled / false positive, or reopen.
 */

async function adminOnly() {
  const user = await resolveAuditSessionUser();
  if (!user) return { error: unauthorized() };
  if (!(await canAuditAgents(user.email)) || !(await getAuditScope(user.email)).all)
    return { error: jsonNoStore({ error: "Este registro solo lo administra la administración." }, { status: 403 }) };
  return { user };
}

function hasBearer(request: NextRequest): boolean {
  return /^Bearer\s+\S/i.test(request.headers.get("authorization") ?? "");
}

async function readJson(request: NextRequest): Promise<{ body: unknown } | { error: Response }> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_INJECTION_BODY_BYTES) return { error: jsonNoStore({ error: "Cuerpo demasiado grande." }, { status: 413 }) };
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_INJECTION_BODY_BYTES)
    return { error: jsonNoStore({ error: "Cuerpo demasiado grande." }, { status: 413 }) };
  try {
    return { body: JSON.parse(raw) };
  } catch {
    return { error: badRequest("JSON inválido.") };
  }
}

export async function POST(request: NextRequest) {
  try {
    const collector = isCollectorRequest(request);
    const agent = collector ? null : await authenticateAgent(request);
    if (!collector && !agent) return unauthorized();

    const parsed = await readJson(request);
    if ("error" in parsed) return parsed.error;

    let report;
    try {
      report = parseInjectionReport(parsed.body);
    } catch (e) {
      if (e instanceof InjectionValidationError) return badRequest(e.message);
      throw e;
    }

    let idAgent: number;
    if (agent) {
      // The key decides the agent; agentCode in the body is ignored.
      idAgent = agent.idAgent;
    } else {
      if (!report.agentCode) return badRequest("Con la llave del recolector indique agentCode.");
      const target = await findActiveAgentByCode(report.agentCode);
      if (!target) return badRequest("El agente indicado no existe o está inactivo.");
      idAgent = target.idAgent;
    }

    const result = await recordInjectionFinding(idAgent, report);
    return jsonNoStore({ ok: true, ...result });
  } catch (error) {
    return serverError("POST /api/chat/auditoria/injection-findings", error);
  }
}

export async function GET(request: NextRequest) {
  try {
    if (hasBearer(request)) {
      // Any agent of the fleet (or the collector) can read the registry to avoid known bad sources.
      if (!isCollectorRequest(request) && !(await authenticateAgent(request))) return unauthorized();
    } else {
      const a = await adminOnly();
      if ("error" in a) return a.error;
    }

    const sinceRaw = request.nextUrl.searchParams.get("since");
    let since: Date | null = null;
    if (sinceRaw) {
      since = new Date(sinceRaw);
      if (Number.isNaN(since.getTime())) return badRequest("El parámetro since debe ser una fecha ISO.");
    }
    const sources = await readInjectionRegistry(since);
    return jsonNoStore({ ok: true, generatedAt: new Date().toISOString(), count: sources.length, sources });
  } catch (error) {
    return serverError("GET /api/chat/auditoria/injection-findings", error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const a = await adminOnly();
    if ("error" in a) return a.error;
    const parsed = await readJson(request);
    if ("error" in parsed) return parsed.error;
    let change;
    try {
      change = parseStatusChange(parsed.body);
    } catch (e) {
      if (e instanceof InjectionValidationError) return badRequest(e.message);
      throw e;
    }
    const updated = await setInjectionFindingStatus(change.ids, change.status);
    if (updated === 0) return jsonNoStore({ error: "No se encontró el hallazgo." }, { status: 404 });
    return jsonNoStore({ ok: true, updated });
  } catch (error) {
    return serverError("PATCH /api/chat/auditoria/injection-findings", error);
  }
}
