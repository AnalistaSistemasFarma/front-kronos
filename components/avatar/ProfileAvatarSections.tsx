'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Avatar, Badge, Button, Card, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { IconAlertTriangle, IconCamera, IconMoodSmile, IconRobot } from '@tabler/icons-react';
import { parseAvatarConfig, sugerenciaParaAgente, svgToDataUri } from '../../lib/avatar/compose';
import { composeAvatarStateSvg } from '../../lib/avatar/state-versions';
import { AVATAR_STATES, AVATAR_STATE_LABEL } from '../../lib/avatar/agent-states';
import { AVATAR_MIMES_PERMITIDOS } from '../../lib/chat/client';
import { uploadAgentPhoto } from '../../lib/chat/agent-photo';
import AgentAvatar from '../chat/AgentAvatar';
import { parseAgentAvatarConfig } from '../../lib/avatar/agente';
import type { AvatarConfig } from '../../lib/avatar/types';
import { agentAvatarSrc, agentInitials } from '../../lib/chat/client';
import AvatarEditor, { configInicial } from './AvatarEditor';
import classes from './avatarEditor.module.css';

/**
 * Secciones del Perfil para el avatar estilo Notion: la de la persona y la de
 * sus asistentes. El resultado de cada operación lo pinta la PÁGINA arriba,
 * con color (convención de SynerLink: el aviso no puede quedar enterrado).
 * Por eso aquí solo se avisa con `onResultado`.
 */

export type Resultado = { tipo: 'ok' | 'error'; mensaje: string };

async function leerError(r: Response, porDefecto: string): Promise<string> {
  const data = (await r.json().catch(() => null)) as { error?: string } | null;
  return data?.error || porDefecto;
}

/* ─────────────────────────────── Persona ─────────────────────────────── */

export function MiAvatarSection({
  onResultado,
  onImagen,
}: {
  onResultado: (r: Resultado) => void;
  /** Nueva imagen de perfil (para refrescar la vista y la sesión). */
  onImagen: (image: string | null) => void | Promise<void>;
}) {
  const [cargando, setCargando] = useState(true);
  const [disponible, setDisponible] = useState(true);
  const [guardada, setGuardada] = useState<AvatarConfig | null>(null);
  const [config, setConfig] = useState<AvatarConfig | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [quitando, setQuitando] = useState(false);

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const r = await fetch('/api/profile/avatar', { cache: 'no-store' });
        if (!r.ok) throw new Error(await leerError(r, 'No se pudo cargar su avatar.'));
        const data = (await r.json()) as { disponible: boolean; config: unknown };
        if (!vivo) return;
        const previa = parseAvatarConfig(data.config, 'user');
        setDisponible(data.disponible);
        setGuardada(previa);
        setConfig(previa ?? configInicial());
      } catch (e) {
        if (!vivo) return;
        setConfig(configInicial());
        onResultado({ tipo: 'error', mensaje: e instanceof Error ? e.message : 'No se pudo cargar su avatar.' });
      } finally {
        if (vivo) setCargando(false);
      }
    })();
    return () => {
      vivo = false;
    };
    // Solo al montar: onResultado cambia en cada render del padre.
  }, []);

  const guardar = async () => {
    if (!config) return;
    setGuardando(true);
    try {
      const r = await fetch('/api/profile/avatar', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      });
      if (!r.ok) throw new Error(await leerError(r, 'No se pudo guardar el avatar.'));
      const data = (await r.json()) as { image: string };
      setGuardada(config);
      await onImagen(data.image);
      onResultado({ tipo: 'ok', mensaje: 'Avatar guardado. Ya se ve en el encabezado y en el chat.' });
    } catch (e) {
      onResultado({ tipo: 'error', mensaje: e instanceof Error ? e.message : 'No se pudo guardar el avatar.' });
    } finally {
      setGuardando(false);
    }
  };

  const quitar = async () => {
    setQuitando(true);
    try {
      const r = await fetch('/api/profile/avatar', { method: 'DELETE' });
      if (!r.ok) throw new Error(await leerError(r, 'No se pudo quitar el avatar.'));
      const data = (await r.json()) as { image: string | null };
      setGuardada(null);
      await onImagen(data.image);
      onResultado({ tipo: 'ok', mensaje: 'Avatar retirado. Se restauró su foto anterior.' });
    } catch (e) {
      onResultado({ tipo: 'error', mensaje: e instanceof Error ? e.message : 'No se pudo quitar el avatar.' });
    } finally {
      setQuitando(false);
    }
  };

  const sinCambios = !!guardada && JSON.stringify(guardada) === JSON.stringify(config);

  return (
    <Card withBorder padding='lg' radius='md'>
      <Title order={3} mb='xs'>
        <Group gap='xs'>
          <IconMoodSmile size={20} />
          Mi avatar
        </Group>
      </Title>
      <Text size='sm' c='dimmed' mb='md'>
        Arme su avatar estilo Notion (DiceBear · Lorelei) parte por parte o genere uno aleatorio. Al guardarlo reemplaza su foto de perfil
        en el encabezado y en el chat; puede quitarlo cuando quiera y volver a la foto anterior.
      </Text>

      {!disponible && (
        <Alert color='yellow' icon={<IconAlertTriangle size={16} />} mb='md'>
          El avatar estilo Notion aún no está habilitado en esta base de datos. Puede probar el editor, pero todavía no
          se puede guardar.
        </Alert>
      )}

      {cargando || !config ? (
        <Group justify='center' py='xl'>
          <Loader size='sm' />
        </Group>
      ) : (
        <Stack gap='md'>
          <AvatarEditor config={config} onChange={setConfig} nombreArchivo='mi-avatar' />
          <Group justify='flex-end'>
            {guardada && (
              <Button variant='default' color='red' onClick={() => void quitar()} loading={quitando}>
                Quitar avatar
              </Button>
            )}
            <Button onClick={() => void guardar()} loading={guardando} disabled={!disponible || sinCambios}>
              {sinCambios ? 'Avatar guardado' : 'Guardar avatar'}
            </Button>
          </Group>
        </Stack>
      )}
    </Card>
  );
}

/* ──────────────────────────────── Agentes ──────────────────────────────── */

interface AgenteGestionable {
  code: string;
  displayName: string;
  avatarUrl: string | null;
  avatarVersion: number | null;
  motivo: 'responsable' | 'administrador' | 'assigned';
  config: unknown;
}

export function AvataresAgentesSection({ onResultado }: { onResultado: (r: Resultado) => void }) {
  const [agentes, setAgentes] = useState<AgenteGestionable[] | null>(null);
  const [editando, setEditando] = useState<string | null>(null);
  const [config, setConfig] = useState<AvatarConfig | null>(null);
  const [ocupado, setOcupado] = useState<'guardar' | 'quitar' | 'foto' | 'quitarFoto' | null>(null);
  const photoInput = useRef<HTMLInputElement | null>(null);
  const [photoTarget, setPhotoTarget] = useState<AgenteGestionable | null>(null);

  useEffect(() => {
    let vivo = true;
    fetch('/api/profile/avatar/agents', { cache: 'no-store' })
      .then(async (r) => (r.ok ? ((await r.json()) as { agentes: AgenteGestionable[] }).agentes : []))
      .catch(() => [])
      .then((lista) => {
        if (vivo) setAgentes(lista);
      });
    return () => {
      vivo = false;
    };
  }, []);

  // Sin asistentes a cargo, la sección no aparece.
  if (!agentes || agentes.length === 0) return null;

  const abrir = (a: AgenteGestionable) => {
    setEditando(a.code);
    // Sin avatar guardado: Lorelei con la semilla del nombre del asistente (como siempre).
    // Un v4 heredado (figura del #554) llega ya convertido a su cabeza-figura.
    setConfig(parseAgentAvatarConfig(a.config) ?? sugerenciaParaAgente(a.displayName));
  };

  const actualizar = (code: string, cambios: Partial<AgenteGestionable>) =>
    setAgentes((prev) => (prev ?? []).map((a) => (a.code === code ? { ...a, ...cambios } : a)));

  const guardar = async (a: AgenteGestionable) => {
    if (!config) return;
    setOcupado('guardar');
    try {
      const r = await fetch(`/api/profile/avatar/agents/${encodeURIComponent(a.code)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      });
      if (!r.ok) throw new Error(await leerError(r, 'No se pudo guardar el avatar del asistente.'));
      const data = (await r.json()) as { avatarUrl: string };
      actualizar(a.code, { avatarUrl: data.avatarUrl, config });
      setEditando(null);
      onResultado({ tipo: 'ok', mensaje: `Avatar de ${a.displayName} guardado. Toda la empresa lo verá en el chat.` });
    } catch (e) {
      onResultado({ tipo: 'error', mensaje: e instanceof Error ? e.message : 'No se pudo guardar el avatar del asistente.' });
    } finally {
      setOcupado(null);
    }
  };

  const quitar = async (a: AgenteGestionable) => {
    setOcupado('quitar');
    try {
      const r = await fetch(`/api/profile/avatar/agents/${encodeURIComponent(a.code)}`, { method: 'DELETE' });
      if (!r.ok) throw new Error(await leerError(r, 'No se pudo quitar el avatar del asistente.'));
      const data = (await r.json()) as { avatarUrl: string | null };
      actualizar(a.code, { avatarUrl: data.avatarUrl, config: null });
      setEditando(null);
      onResultado({ tipo: 'ok', mensaje: `Avatar de ${a.displayName} retirado. Volvió su imagen anterior.` });
    } catch (e) {
      onResultado({ tipo: 'error', mensaje: e instanceof Error ? e.message : 'No se pudo quitar el avatar del asistente.' });
    } finally {
      setOcupado(null);
    }
  };

  // The assistant's own photo (2026-12-04): the same upload as the chat detail.
  const pickPhoto = (a: AgenteGestionable) => {
    setPhotoTarget(a);
    photoInput.current?.click();
  };
  const uploadPhoto = async (file: File | undefined) => {
    const a = photoTarget;
    if (photoInput.current) photoInput.current.value = '';
    if (!a || !file) return;
    setOcupado('foto');
    try {
      const version = await uploadAgentPhoto(a.code, file);
      actualizar(a.code, { avatarVersion: version });
      onResultado({ tipo: 'ok', mensaje: `Foto de ${a.displayName} guardada. Toda la empresa la verá en el chat.` });
    } catch (e) {
      onResultado({ tipo: 'error', mensaje: e instanceof Error ? e.message : 'No se pudo guardar la foto.' });
    } finally {
      setOcupado(null);
      setPhotoTarget(null);
    }
  };

  // Back to the drawn avatar: removes the uploaded photo (same gate as the upload).
  const removePhoto = async (a: AgenteGestionable) => {
    setOcupado('quitarFoto');
    try {
      const r = await fetch(`/api/chat/agents/${encodeURIComponent(a.code)}/avatar`, { method: 'DELETE' });
      if (!r.ok) throw new Error(await leerError(r, 'No se pudo quitar la foto.'));
      const data = (await r.json()) as { avatarUrl: string | null };
      actualizar(a.code, { avatarVersion: null, avatarUrl: data.avatarUrl });
      onResultado({
        tipo: 'ok',
        mensaje: a.config
          ? `Foto de ${a.displayName} retirada. Volvió su avatar dibujado.`
          : `Foto de ${a.displayName} retirada. Use Editar avatar para crearle su avatar dibujado.`,
      });
    } catch (e) {
      onResultado({ tipo: 'error', mensaje: e instanceof Error ? e.message : 'No se pudo quitar la foto.' });
    } finally {
      setOcupado(null);
    }
  };

  return (
    <Card withBorder padding='lg' radius='md'>
      <input
        ref={photoInput}
        type='file'
        accept={AVATAR_MIMES_PERMITIDOS.join(',')}
        hidden
        onChange={(e) => void uploadPhoto(e.currentTarget.files?.[0])}
        data-testid='perfil-agente-foto-entrada'
      />
      <Title order={3} mb='xs'>
        <Group gap='xs'>
          <IconRobot size={20} />
          Avatar de mis asistentes
        </Group>
      </Title>
      <Text size='sm' c='dimmed' mb='md'>
        Asistentes del chat de los que usted es responsable, los asignados solo a usted (o todos, si es administrador). Su avatar es estilo Notion (DiceBear ·
        Lorelei), siempre sonriente; en Cabeza, además de las cuatro de persona, puede elegir un animal, planeta, constelación,
        estrella o robot, y sobre él se siguen poniendo ojos, boca, gafas, pelo y demás. Si aún no tiene, el editor arranca con el
        que sale de su nombre. También puede subirle una foto, reemplazarla o quitarla para volver al avatar dibujado. El
        cambio lo ve toda la empresa.
      </Text>
      <Text size='sm' c='dimmed' mb='md'>
        Con su avatar se generan solas sus versiones <b>pensando</b>, <b>escribiendo</b>, <b>analizando</b> y <b>hablando</b>:
        en el chat, el asistente cambia a la que corresponde mientras trabaja. Con una foto, la foto lleva una insignia animada
        del estado.
      </Text>

      <Stack gap='md'>
        {agentes.map((a) => (
          <Card key={a.code} withBorder radius='md' padding='md'>
            <Group justify='space-between' wrap='nowrap' className={classes.agentRow}>
              <Group gap='sm' wrap='nowrap'>
                <Avatar src={agentAvatarSrc(a) || undefined} alt={a.displayName} radius='xl' size={44}>
                  {agentInitials(a.displayName)}
                </Avatar>
                <div>
                  <Text fw={600}>{a.displayName}</Text>
                  <Badge size='xs' variant='light' color={REASON_COLOR[a.motivo]}>
                    {REASON_LABEL[a.motivo]}
                  </Badge>
                </div>
              </Group>
              {editando !== a.code && (
                <Group gap='xs' wrap='nowrap' className={classes.agentRow}>
                  <Button
                    variant='default'
                    leftSection={<IconCamera size={16} />}
                    onClick={() => pickPhoto(a)}
                    loading={ocupado === 'foto' && photoTarget?.code === a.code}
                    disabled={!!ocupado}
                  >
                    {a.avatarVersion ? 'Reemplazar foto' : 'Subir foto'}
                  </Button>
                  {!!a.avatarVersion && (
                    <Button
                      variant='subtle'
                      color='gray'
                      onClick={() => void removePhoto(a)}
                      loading={ocupado === 'quitarFoto'}
                      disabled={!!ocupado}
                      data-testid='perfil-agente-quitar-foto'
                    >
                      Quitar foto
                    </Button>
                  )}
                  <Button variant='light' onClick={() => abrir(a)} disabled={!!ocupado}>
                    Editar avatar
                  </Button>
                </Group>
              )}
            </Group>

            {editando !== a.code && (
              <SavedVersions agent={a} />
            )}

            {editando === a.code && config && (
              <Stack gap='md' mt='md'>
                <AvatarEditor
                  config={config}
                  onChange={setConfig}
                  owner='agent'
                  semillaFija={a.displayName}
                  nombreArchivo={`avatar-${a.code}`}
                />
                <LiveVersions config={config} />
                <Group justify='flex-end'>
                  <Button variant='subtle' color='gray' onClick={() => setEditando(null)} disabled={!!ocupado}>
                    Cancelar
                  </Button>
                  {!!a.config && (
                    <Button variant='default' onClick={() => void quitar(a)} loading={ocupado === 'quitar'}>
                      Quitar avatar
                    </Button>
                  )}
                  <Button onClick={() => void guardar(a)} loading={ocupado === 'guardar'}>
                    Guardar avatar de {a.displayName}
                  </Button>
                </Group>
              </Stack>
            )}
          </Card>
        ))}
      </Stack>
    </Card>
  );
}

const REASON_LABEL: Record<AgenteGestionable['motivo'], string> = {
  responsable: 'Usted es el responsable',
  assigned: 'Asignado a usted',
  administrador: 'Como administrador',
};
const REASON_COLOR: Record<AgenteGestionable['motivo'], string> = {
  responsable: 'teal',
  assigned: 'blue',
  administrador: 'gray',
};

/** Versions of the SAVED avatar (or of the photo), exactly as the chat shows them. */
function SavedVersions({ agent }: { agent: AgenteGestionable }) {
  return (
    <Group gap='lg' mt='md' wrap='wrap' data-testid='perfil-agente-versiones'>
      {AVATAR_STATES.map((state) => (
        <Stack key={state} gap={4} align='center'>
          <AgentAvatar
            code={agent.code}
            displayName={agent.displayName}
            avatarUrl={agent.avatarUrl}
            avatarVersion={agent.avatarVersion}
            size={52}
            showStatus={false}
            withTooltip={false}
            state={state}
          />
          <Text size='xs' c='dimmed'>
            {AVATAR_STATE_LABEL[state]}
          </Text>
        </Stack>
      ))}
    </Group>
  );
}

/** Versions generated LIVE from what is being edited (before saving). */
function LiveVersions({ config }: { config: AvatarConfig }) {
  const images = useMemo(
    () => AVATAR_STATES.map((state) => ({ state, src: svgToDataUri(composeAvatarStateSvg(config, state)) })),
    [config]
  );
  return (
    <div>
      <Text size='sm' fw={600} mb={4}>
        Así cambia en el chat mientras trabaja
      </Text>
      <Group gap='lg' wrap='wrap' data-testid='perfil-editor-versiones'>
        {images.map(({ state, src }) => (
          <Stack key={state} gap={4} align='center'>
            <Avatar src={src} alt={AVATAR_STATE_LABEL[state]} radius='xl' size={64} />
            <Text size='xs' c='dimmed'>
              {AVATAR_STATE_LABEL[state]}
            </Text>
          </Stack>
        ))}
      </Group>
    </div>
  );
}
