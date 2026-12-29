'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  dbNow,
  refreshInvoiceRows,
  toInvoiceRow,
  type InvoiceAuthorizationRow,
  type InvoiceInboxItem,
  type InvoiceRef,
} from '../../../../lib/authorization/invoiceRows';
import { ATTACHMENT_CLEARED } from '../../../../lib/invoices/assignment';

interface Inbox {
  enabled: boolean;
  invoices: InvoiceInboxItem[];
  unassigned: { companyId: number; company: string; drafts: { docEntry: number; sendDep: string | null }[] }[];
  failedCompanies: { companyId: number; company: string; error: string }[];
}

export type DecisionResult = { ok: boolean; error?: string };

/** Pending supplier invoices of the user, read from SAP apart from the tasks because SAP is slower. */
export function useInvoiceAuthorizations() {
  const [rows, setRows] = useState<InvoiceAuthorizationRow[]>([]);
  const [unassigned, setUnassigned] = useState<Inbox['unassigned']>([]);
  const [failedCompanies, setFailedCompanies] = useState<Inbox['failedCompanies']>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Only the last read counts; a decision also discards a read that started before it.
  const readRef = useRef(0);

  const reload = useCallback(async () => {
    const read = ++readRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/invoices/authorizations', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudieron cargar las facturas');
      if (read !== readRef.current) return;
      const inbox = data as Partial<Inbox>;
      // Checked here: an error inside the state update would take down the whole page.
      if (!Array.isArray(inbox.invoices)) throw new Error('No se pudieron cargar las facturas');
      const fresh = inbox.invoices.map(toInvoiceRow);
      setRows((prev) => refreshInvoiceRows(prev, fresh));
      setUnassigned(inbox.unassigned ?? []);
      setFailedCompanies(inbox.failedCompanies ?? []);
    } catch (e) {
      if (read === readRef.current) setError((e as Error).message);
    } finally {
      if (read === readRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const markDecided = useCallback((ids: ReadonlySet<number>, status: 'autorizado' | 'rechazado') => {
    readRef.current += 1;
    setLoading(false);
    setRows((prev) => prev.map((r) => (ids.has(r.id) ? { ...r, status, resolved_at: dbNow() } : r)));
  }, []);

  return { rows, unassigned, failedCompanies, loading, error, reload, markDecided };
}

export async function decideInvoice(
  { companyId, docEntry }: InvoiceRef,
  action: 'authorize' | 'reject',
  comment: string
): Promise<DecisionResult> {
  try {
    const res = await fetch('/api/invoices/authorizations/decision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId, docEntry, action, comment }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || `Error ${res.status}` };
    if (data.attachmentCleared) toast(ATTACHMENT_CLEARED, { id: 'invoice-attachment-cleared' });
    return { ok: true };
  } catch {
    return { ok: false, error: 'Error de red al registrar la decisión de la factura' };
  }
}

/** One invoice at a time (each decision opens its own SAP session); the other rows go in parallel. */
export function runDecisions<R extends { invoice?: InvoiceRef }, T>(
  rows: readonly R[],
  decide: (row: R) => Promise<T>
): Promise<T[]> {
  let queue: Promise<unknown> = Promise.resolve();
  return Promise.all(
    rows.map((row) => {
      if (!row.invoice) return decide(row);
      const result = queue.then(() => decide(row));
      queue = result.catch(() => undefined);
      return result;
    })
  );
}
