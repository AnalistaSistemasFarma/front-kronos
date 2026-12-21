import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { AgentAuditPinGate, AgentAuditUnlockWatcher } from '../../../../../components/chat/auditoria/AgentAuditPinGate';
import { getAgentAuditStepUpState } from '../../../../../lib/agent-audit/step-up';

export const dynamic = 'force-dynamic';

/**
 * Agent audit module gate (2026-12-17): every page under /process/chat/auditoria needs the
 * module PIN unlock (step-up) on top of the module permission the pages and their API check.
 * Without it the PIN form is rendered instead of the page; the API refuses on its own too.
 */
export default async function AgentAuditLayout({ children }: { children: ReactNode }) {
  const state = await getAgentAuditStepUpState();
  if (state.status === 'no-session') redirect('/login');
  if (state.status !== 'unlocked') return <AgentAuditPinGate status={state.status} />;
  return (
    <>
      {children}
      <AgentAuditUnlockWatcher expiresAt={state.expiresAt} />
    </>
  );
}
