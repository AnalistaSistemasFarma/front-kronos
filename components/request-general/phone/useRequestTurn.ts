import { useEffect, useState } from 'react';
import { isPlainAuthorization } from '../../../lib/authorization/decision';

export type PendingAuthorization = {
  taskId: number;
  since: string | null;
  /** Decided with the plain call. A signature or a document validation is decided on its document. */
  plain: boolean;
  /** Without an assignee: anybody of its type can take it. */
  shared: boolean;
};

type Row = {
  id_task_request?: number;
  id_request_general?: number;
  arrived_at?: string | null;
  assigned_task?: string | null;
  resolution?: string | null;
  type_authorization?: string | null;
  task?: string | null;
};

/**
 * Authorization of this request that waits for the person, asked to the same list as «Autorizaciones»: the
 * server decides whose it is, also for the shared ones. The detail never guesses it from the name of a task.
 */
export function usePendingAuthorization(requestId: number | null, active: boolean, version = 0): PendingAuthorization | null {
  const [pending, setPending] = useState<(PendingAuthorization & { key: string }) | null>(null);
  const key = `${requestId}-${version}`;
  useEffect(() => {
    if (!active || !requestId) return;
    let current = true;
    fetch(`/api/authorization/authorization-activities?id=${requestId}`, { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : []))
      .then((rows: Row[]) => {
        if (!current) return;
        const mine = Array.isArray(rows) ? rows.find((row) => Number(row.id_request_general) === requestId) : undefined;
        setPending(
          mine?.id_task_request
            ? { key, taskId: Number(mine.id_task_request), since: mine.arrived_at ?? null, plain: isPlainAuthorization(mine), shared: !mine.assigned_task }
            : null
        );
      })
      .catch(() => {
        // Without the answer the page shows what it knows: the step and who has it.
      });
    return () => {
      current = false;
    };
  }, [requestId, active, key]);
  return active && pending?.key === key ? pending : null;
}

export const authorizationHref = (requestId: number, taskId: number) => `/process/authorization?highlight=${taskId}&request=${requestId}`;
