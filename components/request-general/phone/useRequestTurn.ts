import { useEffect, useState } from 'react';

export type PendingAuthorization = { taskId: number; since: string | null };

/**
 * Authorization of this request that waits for the person, asked to the same list as «Autorizaciones»: the
 * server decides whose it is, also for the shared ones. The detail never guesses it from the name of a task.
 */
export function usePendingAuthorization(requestId: number | null, active: boolean): PendingAuthorization | null {
  const [pending, setPending] = useState<(PendingAuthorization & { requestId: number }) | null>(null);
  useEffect(() => {
    if (!active || !requestId) return;
    let current = true;
    fetch(`/api/authorization/authorization-activities?id=${requestId}`, { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : []))
      .then((rows: { id_task_request?: number; id_request_general?: number; arrived_at?: string | null }[]) => {
        if (!current) return;
        const mine = Array.isArray(rows) ? rows.find((row) => Number(row.id_request_general) === requestId) : undefined;
        setPending(mine?.id_task_request ? { requestId, taskId: Number(mine.id_task_request), since: mine.arrived_at ?? null } : null);
      })
      .catch(() => {
        // Without the answer the page shows what it knows: the step and who has it.
      });
    return () => {
      current = false;
    };
  }, [requestId, active]);
  return active && pending?.requestId === requestId ? pending : null;
}

export const authorizationHref = (requestId: number, taskId: number) => `/process/authorization?highlight=${taskId}&request=${requestId}`;
