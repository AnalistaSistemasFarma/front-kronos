/**
 * Prompt-injection source registry — database part (Prisma). Validation lives
 * in ./injection-rules.ts. Reuses agent_audit_finding with
 * rule_code = 'prompt_injection' (no DDL).
 */
import { prisma } from '../prisma';
import {
  aggregateRegistry,
  buildDetail,
  buildSubject,
  buildTitle,
  INJECTION_RULE_CODE,
  isReopenSuppressed,
  type FindingStatus,
  type InjectionReport,
  type RegistryEntry,
} from './injection-rules';

export interface RecordResult {
  id: number;
  isNew: boolean;
  suppressed: boolean;
}

/** Upserts one report for the given agent. */
export async function recordInjectionFinding(
  idAgent: number,
  report: InjectionReport,
  now = new Date()
): Promise<RecordResult> {
  const subject = buildSubject(report.sourceType, report.source);
  const key = { id_agent: idAgent, rule_code: INJECTION_RULE_CODE, subject };
  const detail = buildDetail(report);
  const title = buildTitle(report.source);

  const existing = await prisma.agentAuditFinding.findUnique({
    where: { id_agent_rule_code_subject: key },
    select: { id: true, status: true, resolved_at: true },
  });

  if (existing && isReopenSuppressed(existing.status, existing.resolved_at, now)) {
    return { id: existing.id, isNew: false, suppressed: true };
  }

  if (existing) {
    await prisma.agentAuditFinding.update({
      where: { id: existing.id },
      data: { severity: report.severity, title, detail, status: 'abierto', last_seen_at: now, resolved_at: null },
    });
    return { id: existing.id, isNew: false, suppressed: false };
  }

  try {
    const created = await prisma.agentAuditFinding.create({
      data: {
        ...key,
        severity: report.severity,
        title,
        detail,
        status: 'abierto',
        first_seen_at: now,
        last_seen_at: now,
      },
      select: { id: true },
    });
    return { id: created.id, isNew: true, suppressed: false };
  } catch (e) {
    // Concurrent report of the same source by the same agent: the other request won.
    if ((e as { code?: string } | null)?.code === 'P2002') {
      const row = await prisma.agentAuditFinding.update({
        where: { id_agent_rule_code_subject: key },
        data: { last_seen_at: now },
        select: { id: true },
      });
      return { id: row.id, isNew: false, suppressed: false };
    }
    throw e;
  }
}

export const REGISTRY_LIMIT = 2000;

/** Open prompt_injection findings of the whole fleet, aggregated by source. */
export async function readInjectionRegistry(since: Date | null): Promise<RegistryEntry[]> {
  const rows = await prisma.agentAuditFinding.findMany({
    where: {
      rule_code: INJECTION_RULE_CODE,
      status: 'abierto',
      ...(since ? { last_seen_at: { gte: since } } : {}),
    },
    orderBy: { last_seen_at: 'desc' },
    take: REGISTRY_LIMIT,
    select: {
      id: true,
      subject: true,
      severity: true,
      detail: true,
      first_seen_at: true,
      last_seen_at: true,
      agent: { select: { code: true } },
    },
  });
  return aggregateRegistry(
    rows.map((r) => ({
      id: r.id,
      subject: r.subject,
      severity: r.severity,
      detail: r.detail,
      firstSeenAt: r.first_seen_at,
      lastSeenAt: r.last_seen_at,
      agentCode: r.agent.code,
    }))
  );
}

/** Marks prompt_injection findings as handled / false positive, or reopens them. */
export async function setInjectionFindingStatus(ids: number[], status: FindingStatus, now = new Date()): Promise<number> {
  const result = await prisma.agentAuditFinding.updateMany({
    where: { id: { in: ids }, rule_code: INJECTION_RULE_CODE },
    data: status === 'resuelto' ? { status, resolved_at: now } : { status, resolved_at: null, last_seen_at: now },
  });
  return result.count;
}

/** Resolves an active agent by code (collector key path). */
export async function findActiveAgentByCode(code: string): Promise<{ idAgent: number; code: string } | null> {
  const agent = await prisma.agent.findFirst({
    where: { code, is_active: true },
    select: { id_agent: true, code: true },
  });
  return agent ? { idAgent: agent.id_agent, code: agent.code } : null;
}
