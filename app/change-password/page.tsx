'use client';

/**
 * Password change page (2026-12-10). The middleware sends here every page of a session with a
 * pending forced change (first login, admin reset or expiry); it also works as a plain change
 * page. Policy and history are checked by POST /api/profile/change-password.
 */
import { useState } from 'react';
import { signOut, useSession } from 'next-auth/react';
import { finishMeetingRecordingForLogout } from '../../lib/meeting-recorder/recorder-browser';
import { closeMailCache } from '../../lib/correo/mailClientCache';
import { clearStoredFont } from '../../lib/theme/fontPaint';
import { clearRequestDrafts } from '../../lib/requests-general/requestDraft';
import { Alert, Button, Group, List, Paper, PasswordInput, Stack, Text, Title } from '@mantine/core';
import { IconAlertCircle, IconKey, IconLogout } from '@tabler/icons-react';
import toast from 'react-hot-toast';
import { usePasswordPolicyRules } from '../../components/auth/usePasswordPolicyRules';
import { passwordChangeReasonMessage } from '../../lib/auth/account-security/password-policy';

export default function ChangePasswordPage() {
  const { data: session, status, update } = useSession();
  const rules = usePasswordPolicyRules(status === 'authenticated');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const reason = session?.security?.passwordChangeReason ?? null;

  if (status === 'unauthenticated') {
    if (typeof window !== 'undefined') window.location.assign('/login?callbackUrl=%2Fchange-password');
    return null;
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors([]);
    if (next !== confirm) {
      setErrors(['La nueva contraseña y su confirmación no coinciden.']);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/profile/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: current, newPassword: next, confirmPassword: confirm }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrors(Array.isArray(body?.errors) && body.errors.length ? body.errors : [body?.error || 'No se pudo cambiar la contraseña.']);
        return;
      }
      // Refreshes the session: the server re-reads the state and lifts the block.
      await update();
      toast.success('Contraseña actualizada.');
      window.location.assign('/home');
    } catch {
      setErrors(['No se pudo cambiar la contraseña. Intente de nuevo.']);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        background: 'var(--mantine-color-body)',
      }}
    >
      <Paper withBorder shadow='md' radius='lg' p='xl' style={{ width: '100%', maxWidth: 460 }}>
        <form onSubmit={(e) => void submit(e)}>
          <Stack gap='md'>
            <Group gap='xs'>
              <IconKey size={22} />
              <Title order={2} style={{ fontSize: '1.25rem' }}>
                Cambiar contraseña
              </Title>
            </Group>
            {reason && (
              <Alert color='orange' variant='light' icon={<IconAlertCircle size={16} />}>
                {passwordChangeReasonMessage(reason)}
              </Alert>
            )}
            {rules.length > 0 && (
              <div>
                <Text size='sm' fw={500} mb={4}>
                  La nueva contraseña debe cumplir:
                </Text>
                <List size='sm' spacing={2}>
                  {rules.map((r) => (
                    <List.Item key={r}>{r}</List.Item>
                  ))}
                </List>
              </div>
            )}
            <PasswordInput
              label='Contraseña actual'
              value={current}
              onChange={(e) => setCurrent(e.currentTarget.value)}
              autoComplete='current-password'
              required
              size='md'
            />
            <PasswordInput
              label='Nueva contraseña'
              value={next}
              onChange={(e) => setNext(e.currentTarget.value)}
              autoComplete='new-password'
              required
              size='md'
            />
            <PasswordInput
              label='Confirmar nueva contraseña'
              value={confirm}
              onChange={(e) => setConfirm(e.currentTarget.value)}
              autoComplete='new-password'
              required
              size='md'
            />
            {errors.length > 0 && (
              <Alert color='red' variant='light' icon={<IconAlertCircle size={16} />}>
                <Stack gap={2}>
                  {errors.map((m) => (
                    <Text key={m} size='sm'>
                      {m}
                    </Text>
                  ))}
                </Stack>
              </Alert>
            )}
            <Group justify='space-between' wrap='wrap' gap='xs'>
              <Button
                variant='subtle'
                color='gray'
                leftSection={<IconLogout size={16} />}
                onClick={() => {
                  closeMailCache();
                  clearRequestDrafts();
                  clearStoredFont();
                  void finishMeetingRecordingForLogout().then(() => signOut({ callbackUrl: '/login' }));
                }}
              >
                Cerrar sesión
              </Button>
              <Button type='submit' loading={saving} disabled={!current || !next || !confirm}>
                Guardar contraseña
              </Button>
            </Group>
          </Stack>
        </form>
      </Paper>
    </div>
  );
}
