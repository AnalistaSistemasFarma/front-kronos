'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Button, Paper, PasswordInput, Stack, Text, Title } from '@mantine/core';
import { IconLock, IconShieldLock } from '@tabler/icons-react';

/**
 * PIN form of the agent audit module (step-up). Shown by the module layout instead of the
 * page until the PIN unlocks it for 15 minutes. The PIN only travels in the POST body to
 * /api/security/step-up/agent-audit; it is never stored in the browser.
 */
export function AgentAuditPinGate({ status }: { status: 'required' | 'not-configured' }) {
  const router = useRouter();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!pin || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/security/step-up/agent-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
        cache: 'no-store',
      });
      setPin('');
      if (res.ok) {
        router.refresh();
        return;
      }
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      setError(data?.error || 'No se pudo validar el PIN.');
    } catch {
      setError('No se pudo validar el PIN. Revise su conexión.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className='app-page-shell app-page-shell--fill min-h-screen'>
      <div className='max-w-md mx-auto py-16 px-4'>
        <Paper withBorder radius='lg' p='xl'>
          <Stack gap='md'>
            <Stack gap={4} align='center'>
              <IconShieldLock size={36} />
              <Title order={3}>Auditoría de agentes</Title>
            </Stack>
            {status === 'not-configured' ? (
              <Alert icon={<IconLock size={18} />} color='yellow' radius='md' title='PIN de auditoría no configurado'>
                El módulo está bloqueado hasta que la administración configure el PIN.
              </Alert>
            ) : (
              <form onSubmit={submit}>
                <Stack gap='sm'>
                  <Text size='sm' c='dimmed'>
                    Este módulo exige el PIN de auditoría. El acceso dura 15 minutos.
                  </Text>
                  <PasswordInput
                    label='PIN de auditoría'
                    value={pin}
                    onChange={(e) => setPin(e.currentTarget.value)}
                    autoComplete='off'
                    autoFocus
                    maxLength={128}
                    styles={{ input: { fontSize: 16 } }}
                    data-testid='agent-audit-pin-input'
                  />
                  {error ? (
                    <Alert color='red' radius='md' data-testid='agent-audit-pin-error'>
                      {error}
                    </Alert>
                  ) : null}
                  <Button type='submit' loading={busy} disabled={!pin}>
                    Desbloquear
                  </Button>
                </Stack>
              </form>
            )}
          </Stack>
        </Paper>
      </div>
    </div>
  );
}

/** Re-renders the layout when the unlock expires, so the PIN form comes back by itself. */
export function AgentAuditUnlockWatcher({ expiresAt }: { expiresAt: number }) {
  const router = useRouter();
  useEffect(() => {
    const delay = Math.max(0, expiresAt - Date.now()) + 1_000;
    const timer = window.setTimeout(() => router.refresh(), Math.min(delay, 2_147_000_000));
    return () => window.clearTimeout(timer);
  }, [expiresAt, router]);
  return null;
}
