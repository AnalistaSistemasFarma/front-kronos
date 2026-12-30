'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Alert } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import toast from 'react-hot-toast';
import { AUTHORIZED, REJECTED, saveAuthorizationDecision, type DecisionStatus } from '../../../lib/authorization/decision';
import { celebrate } from '../../../lib/ui/celebrate';
import { StillCelebration } from '../../ui/StillCelebration';
import { AuthorizeDialog, RejectDialog, type DecisionRow } from '../../authorization/AuthorizationDialogs';

export type DecisionActions = { onAuthorize: () => void; onReject: () => void; busy: boolean };

/**
 * Authorizing and rejecting from the detail of a request on phones (2026-12-28): the confirmations, the required
 * reason and the call of «Autorizaciones». The server checks the person again and refuses what is not hers.
 */
export function useAuthorizationDecision({
  row,
  userId,
  onDone,
}: {
  /** Null when there is nothing to decide here. */
  row: DecisionRow | null;
  userId: string | null;
  /** The page reads the request again, also after a failure: somebody else may have decided. */
  onDone: () => void;
}): { actions: DecisionActions | null; dialogs: ReactNode; problem: ReactNode } {
  const [open, setOpen] = useState<'authorize' | 'reject' | null>(null);
  const [reason, setReason] = useState('');
  const [reasonMissing, setReasonMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ title: string; text: string } | null>(null);
  const sendingRef = useRef(false);

  const decide = async (status: DecisionStatus, resolution: string | null) => {
    if (!row || !userId || sendingRef.current) return;
    sendingRef.current = true;
    setOpen(null);
    setProblem(null);
    setBusy(true);
    const result = await saveAuthorizationDecision({ taskId: row.id, status, userId, resolution });
    sendingRef.current = false;
    setBusy(false);
    if (result.ok && status === AUTHORIZED) {
      toast.success(<>Solicitud autorizada{result.celebrate ? <StillCelebration action='authorization' /> : null}</>);
      if (result.celebrate) celebrate('authorization');
    } else if (result.ok) {
      toast.success('Solicitud rechazada');
    } else {
      setProblem({
        title: status === AUTHORIZED ? 'No se pudo autorizar' : 'No se pudo rechazar',
        text: result.lost ? 'No hubo respuesta. Revise aquí el estado antes de intentar de nuevo.' : result.error || 'Intente de nuevo.',
      });
    }
    onDone();
  };

  const confirmRejection = () => {
    const text = reason.trim();
    if (!text) {
      setReasonMissing(true);
      return;
    }
    void decide(REJECTED, text);
  };

  const rows = row ? [row] : [];
  return {
    actions: row
      ? {
          busy,
          onAuthorize: () => setOpen('authorize'),
          onReject: () => {
            setReason('');
            setReasonMissing(false);
            setOpen('reject');
          },
        }
      : null,
    dialogs: (
      <>
        <AuthorizeDialog opened={open === 'authorize'} onClose={() => setOpen(null)} count={1} rows={rows} loading={busy} onConfirm={() => void decide(AUTHORIZED, null)} />
        <RejectDialog
          opened={open === 'reject'}
          onClose={() => setOpen(null)}
          count={1}
          rows={rows}
          loading={busy}
          reason={reason}
          onReason={setReason}
          error={reasonMissing}
          onError={setReasonMissing}
          onConfirm={confirmRejection}
        />
      </>
    ),
    problem: problem && (
      <Alert icon={<IconAlertCircle size={20} />} title={problem.title} color='red' radius='lg' withCloseButton onClose={() => setProblem(null)}>
        {problem.text}
      </Alert>
    ),
  };
}
