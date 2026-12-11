'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Modal,
  Stack,
  Switch,
  Text,
} from '@mantine/core';
import { IconAlertTriangle, IconCamera, IconCheck } from '@tabler/icons-react';
import AgentAvatar from './AgentAvatar';
import {
  AVATAR_LADO,
  AVATAR_MIMES_PERMITIDOS,
  describeAgentStatus,
  type ChatAgentDto,
  type ChatStatusDto,
} from '../../lib/chat/client';
import { uploadAgentPhoto } from '../../lib/chat/agent-photo';

/**
 * ASSISTANT DETAIL — who it is, where it is and, for whoever manages it
 * (administrator, owner or the only person it is assigned to), its photo.
 *
 * Pedido de Nicolás (2026-09-09): "cuando le dé click a Orus o a la foto de
 * perfil debería ver el detalle del agente, y en ese detalle poderle cambiar
 * la imagen". Se abre desde el ENCABEZADO de la conversación —el nombre y la
 * foto—, igual que en WhatsApp se toca el contacto para ver su ficha. Tocar la
 * tarjeta de la lista sigue abriendo el chat, que es lo que uno espera de una
 * lista de conversaciones.
 */
export default function AgentDetailModal({
  agent,
  status,
  puedeEditar,
  abierto,
  onCerrar,
  onFotoCambiada,
}: {
  agent: ChatAgentDto | null;
  status: ChatStatusDto | null;
  /** Administrator: «Agente de desarrollo» switch and the photo. The real
   *  gate is in the endpoints; this only decides what is painted. Owners and
   *  assignees get the photo too (resolved below with the managed list). */
  puedeEditar: boolean;
  abierto: boolean;
  onCerrar: () => void;
  /** Avisa la versión nueva para refrescar la imagen sin recargar la página. */
  onFotoCambiada: (idAgent: number, version: number) => void;
}) {
  const entrada = useRef<HTMLInputElement>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);
  const [removing, setRemoving] = useState(false);
  // Photo: administrators, the owner (agent_profile.owner_email) or the only
  // person it is assigned to — the same list the Profile uses (findManagedAgent).
  const [canManagePhoto, setCanManagePhoto] = useState(false);

  // Marca «Agente de desarrollo» (agent.es_desarrollo). Solo se consulta si
  // quien mira es administrador; el endpoint vuelve a validarlo.
  const codigo = agent?.code ?? null;
  const [esDesarrollo, setEsDesarrollo] = useState<boolean | null>(null);
  const [guardandoDev, setGuardandoDev] = useState(false);
  const [avisoDev, setAvisoDev] = useState<{ ok: boolean; texto: string } | null>(null);

  useEffect(() => {
    setEsDesarrollo(null);
    setAvisoDev(null);
    if (!puedeEditar || !abierto || !codigo) return;
    let vigente = true;
    void fetch(`/api/chat/agents/${encodeURIComponent(codigo)}/desarrollo`, { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!vigente) return;
        if (!res.ok) throw new Error(data?.error ?? `No se pudo leer la marca (${res.status}).`);
        setEsDesarrollo(data?.esDesarrollo === true);
      })
      .catch((e: Error) => {
        if (vigente) setAvisoDev({ ok: false, texto: e.message });
      });
    return () => {
      vigente = false;
    };
  }, [puedeEditar, abierto, codigo]);

  useEffect(() => {
    setCanManagePhoto(false);
    if (!abierto || !codigo) return;
    if (puedeEditar) {
      setCanManagePhoto(true);
      return;
    }
    let vigente = true;
    void fetch('/api/profile/avatar/agents', { cache: 'no-store' })
      .then(async (res) => (res.ok ? ((await res.json()) as { agentes?: Array<{ code: string }> }).agentes ?? [] : []))
      .catch(() => [] as Array<{ code: string }>)
      .then((lista) => {
        if (vigente) setCanManagePhoto(lista.some((a) => a.code === codigo));
      });
    return () => {
      vigente = false;
    };
  }, [puedeEditar, abierto, codigo]);

  const cambiarDesarrollo = async (valor: boolean) => {
    if (!codigo) return;
    setGuardandoDev(true);
    setAvisoDev(null);
    try {
      const res = await fetch(`/api/chat/agents/${encodeURIComponent(codigo)}/desarrollo`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ esDesarrollo: valor }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? `No se pudo guardar (${res.status}).`);
      setEsDesarrollo(data?.esDesarrollo === true);
      setAvisoDev({
        ok: true,
        texto: valor ? 'Quedó marcado como agente de desarrollo.' : 'Ya no es agente de desarrollo.',
      });
    } catch (e) {
      setAvisoDev({ ok: false, texto: (e as Error).message });
    } finally {
      setGuardandoDev(false);
    }
  };

  if (!agent) return null;
  const view = describeAgentStatus(status);

  const subir = async (archivo: File) => {
    setError(null);
    setListo(false);

    setSubiendo(true);
    try {
      onFotoCambiada(agent.idAgent, await uploadAgentPhoto(agent.code, archivo));
      setListo(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSubiendo(false);
      if (entrada.current) entrada.current.value = '';
    }
  };

  const removePhoto = async () => {
    setError(null);
    setListo(false);
    setRemoving(true);
    try {
      const res = await fetch(`/api/chat/agents/${encodeURIComponent(agent.code)}/avatar`, { method: 'DELETE' });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(data?.error ?? `No se pudo quitar la foto (${res.status}).`);
      onFotoCambiada(agent.idAgent, 0);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRemoving(false);
    }
  };

  return (
    <Modal
      opened={abierto}
      onClose={onCerrar}
      title={`Detalle de ${agent.displayName}`}
      radius='lg'
      centered
      classNames={{ content: 'chat-surface' }}
    >
      <Stack gap='md'>
        <Group gap='md' wrap='nowrap' align='flex-start'>
          <AgentAvatar
            code={agent.code}
            displayName={agent.displayName}
            avatarUrl={agent.avatarUrl}
            avatarVersion={agent.avatarVersion}
            status={status}
            size={72}
            withTooltip={false}
          />
          <Box style={{ minWidth: 0 }}>
            <Text fw={700}>{agent.displayName}</Text>
            {agent.handle && (
              <Text size='sm' className='chat-text-muted'>
                {agent.handle}
              </Text>
            )}
            <Text size='xs' className='chat-text-muted'>
              {view.label}
            </Text>
          </Box>
        </Group>

        {agent.description && <Text size='sm'>{agent.description}</Text>}

        <Box>
          <Text size='xs' fw={600} mb={4}>
            {agent.companies.length === 1 ? 'Empresa' : 'Empresas'}
          </Text>
          <Group gap={6}>
            {agent.companies.map((c) => (
              <Badge key={c.idCompany} size='sm' variant='light' color={c.isPrimary ? 'blue' : 'gray'}>
                {c.companyName}
              </Badge>
            ))}
          </Group>
        </Box>

        {puedeEditar && (
          <Box>
            {avisoDev && (
              <Alert
                mb='xs'
                color={avisoDev.ok ? 'green' : 'red'}
                radius='md'
                icon={avisoDev.ok ? <IconCheck size={16} /> : <IconAlertTriangle size={16} />}
                p='xs'
              >
                <Text size='xs'>{avisoDev.texto}</Text>
              </Alert>
            )}
            <Switch
              label='Agente de desarrollo'
              description='Puede trabajar código en proyectos con política de desarrollo.'
              checked={esDesarrollo === true}
              disabled={esDesarrollo === null || guardandoDev}
              onChange={(event) => void cambiarDesarrollo(event.currentTarget.checked)}
            />
          </Box>
        )}

        {canManagePhoto && (
          <Box>
            <Text size='xs' fw={600} mb={4}>
              Foto
            </Text>
            <Text size='xs' className='chat-text-muted' mb='xs'>
              Se recorta al centro y se guarda en {AVATAR_LADO}×{AVATAR_LADO}. La ve todo el que
              tenga este asistente.
            </Text>

            {/* ETIQUETA, no un botón que llame a click() por programa: abrir el
                selector de archivos desde JavaScript es frágil en el celular
                —se pierde el gesto y no pasa nada—. Es la misma razón por la
                que el clip del compositor se hizo así. */}
            <Button
              component='label'
              htmlFor={`avatar-${agent.code}`}
              variant='light'
              size='xs'
              radius='md'
              leftSection={<IconCamera size={14} />}
              loading={subiendo}
            >
              {agent.avatarVersion ? 'Reemplazar la foto' : 'Subir una foto'}
              <input
                ref={entrada}
                id={`avatar-${agent.code}`}
                type='file'
                accept={AVATAR_MIMES_PERMITIDOS.join(',')}
                style={{ display: 'block', width: 0, height: 0, opacity: 0 }}
                onChange={(event) => {
                  const archivo = event.currentTarget.files?.[0];
                  if (archivo) void subir(archivo);
                }}
              />
            </Button>
            {!!agent.avatarVersion && (
              <Button
                variant='subtle'
                color='gray'
                size='xs'
                radius='md'
                ml='xs'
                loading={removing}
                disabled={subiendo}
                onClick={() => void removePhoto()}
              >
                Quitar la foto y usar el avatar dibujado
              </Button>
            )}

            {listo && (
              <Alert mt='xs' color='green' radius='md' icon={<IconCheck size={16} />} p='xs'>
                <Text size='xs'>Foto actualizada.</Text>
              </Alert>
            )}
            {error && (
              <Alert mt='xs' color='red' radius='md' icon={<IconAlertTriangle size={16} />} p='xs'>
                <Text size='xs'>{error}</Text>
              </Alert>
            )}
          </Box>
        )}
      </Stack>
    </Modal>
  );
}
