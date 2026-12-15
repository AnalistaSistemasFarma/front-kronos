'use client';

import { useState } from 'react';
import { Alert, Badge, Button, Card, Group, PasswordInput, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import { IconAlertCircle, IconCheck, IconKey } from '@tabler/icons-react';
import { formatDateCO } from '../tareas/format';
import { sgcSend, useSgcFetch } from '../useSgcFetch';
import { SGC_SIGNATURE_PASSWORD_RECENT_LOGIN_MINUTES, signaturePasswordDenial, type SgcSignaturePasswordAction, type SgcSignaturePasswordStatus } from '../../../lib/sgc/signature/signaturePassword';

/**
 * COD-15 (URS-FIR-02) — «Contraseña de firma»: who logs in with Microsoft (no SynerLink password)
 * defines here the personal password used to re-authenticate when signing; can change it (with the
 * current one) or reset it (after a recent Microsoft sign-in). Nothing to do for people with a
 * SynerLink password: they sign with it.
 */
export default function SgcSignaturePasswordCard() {
  const { data, error, reload } = useSgcFetch<SgcSignaturePasswordStatus>('/api/sgc/signature/password');
  const [action, setAction] = useState<SgcSignaturePasswordAction>('change');
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  if (error) {
    return (
      <Alert color='red' icon={<IconAlertCircle size={16} />} mt='md'>
        {error}
      </Alert>
    );
  }
  if (!data || data.mode !== 'firma') return null;

  const effective: SgcSignaturePasswordAction = data.configured ? action : 'set';
  const denial = signaturePasswordDenial(effective, data);
  const ready = !denial && password.length > 0 && confirmation.length > 0 && (effective !== 'change' || currentPassword.length > 0);

  const submit = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await sgcSend('/api/sgc/signature/password', 'POST', { action: effective, password, confirmation, currentPassword: effective === 'change' ? currentPassword : undefined });
      setMsg({ ok: true, text: effective === 'set' ? 'Contraseña de firma definida: úsela al firmar en el SGC.' : effective === 'change' ? 'Contraseña de firma cambiada.' : 'Contraseña de firma restablecida.' });
      reload();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setCurrentPassword('');
      setPassword('');
      setConfirmation('');
      setBusy(false);
    }
  };

  return (
    <Card withBorder radius='md' p='lg' mt='md' data-testid='sgc-contrasena-firma'>
      <Stack gap='sm'>
        <Group justify='space-between'>
          <Title order={5} className='flex items-center gap-2'>
            <IconKey size={18} />
            Contraseña de firma
          </Title>
          {data.configured ? (
            <Badge color='teal' variant='light'>
              Definida {data.configuredAt ? `el ${formatDateCO(data.configuredAt)}` : ''}
            </Badge>
          ) : (
            <Badge color='orange' variant='light'>
              Sin definir
            </Badge>
          )}
        </Group>
        <Text size='sm'>
          Usted ingresa a SynerLink con su cuenta de Microsoft y no tiene contraseña de SynerLink. Para firmar documentos del SGC debe confirmar su identidad con una contraseña de firma personal: la escribe en cada firma. Se guarda cifrada y nadie más la conoce.
        </Text>
        {data.configured && (
          <SegmentedControl
            value={action}
            onChange={(v) => setAction(v as SgcSignaturePasswordAction)}
            data={[
              { value: 'change', label: 'Cambiar' },
              { value: 'reset', label: 'La olvidé (restablecer)' },
            ]}
            data-testid='sgc-contrasena-firma-accion'
          />
        )}
        {effective === 'reset' && (
          <Text size='xs' c='dimmed'>
            Para restablecerla debe haber ingresado con Microsoft hace menos de {SGC_SIGNATURE_PASSWORD_RECENT_LOGIN_MINUTES} minutos. Si no es así, cierre sesión e ingrese de nuevo.
          </Text>
        )}
        {denial && (
          <Alert color='orange' icon={<IconAlertCircle size={16} />}>
            {denial}
          </Alert>
        )}
        {effective === 'change' && <PasswordInput label='Contraseña de firma actual' value={currentPassword} onChange={(e) => setCurrentPassword(e.currentTarget.value)} autoComplete='current-password' data-testid='sgc-contrasena-firma-actual' />}
        <PasswordInput label='Nueva contraseña de firma' value={password} onChange={(e) => setPassword(e.currentTarget.value)} autoComplete='new-password' data-testid='sgc-contrasena-firma-nueva' />
        <PasswordInput label='Confirme la nueva contraseña de firma' value={confirmation} onChange={(e) => setConfirmation(e.currentTarget.value)} autoComplete='new-password' data-testid='sgc-contrasena-firma-confirmacion' />
        {data.policy.length > 0 && (
          <Text size='xs' c='dimmed'>
            {data.policy.join(' ')}
          </Text>
        )}
        {msg && (
          <Alert color={msg.ok ? 'teal' : 'red'} icon={msg.ok ? <IconCheck size={16} /> : <IconAlertCircle size={16} />} data-testid='sgc-contrasena-firma-mensaje'>
            {msg.text}
          </Alert>
        )}
        <Group justify='flex-end'>
          <Button disabled={!ready} loading={busy} onClick={submit} data-testid='sgc-contrasena-firma-guardar'>
            {effective === 'set' ? 'Definir contraseña de firma' : effective === 'change' ? 'Cambiar contraseña de firma' : 'Restablecer contraseña de firma'}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
