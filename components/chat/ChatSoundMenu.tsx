'use client';

import { useEffect, useState } from 'react';
import { ActionIcon, Menu, Tooltip } from '@mantine/core';
import { IconCheck, IconVolume, IconVolumeOff } from '@tabler/icons-react';
import {
  TONOS_MENSAJE,
  guardarTonoMensaje,
  previsualizarTono,
  tonoMensaje,
  type TonoMensaje,
} from '../../lib/chat/message-sound';
import { brandName } from '../../lib/brand/config';

/**
 * Elegir el SONIDO DE MENSAJE NUEVO de este equipo (o "Silencio"). Al elegir
 * un tono suena de una vez como vista previa. Vive en localStorage: es una
 * comodidad del equipo, igual que el sonido del zumbido.
 */
function useMessageSound() {
  const [tono, setTono] = useState<TonoMensaje>('campanita');
  useEffect(() => setTono(tonoMensaje()), []);

  const elegir = (siguiente: TonoMensaje) => {
    setTono(siguiente);
    guardarTonoMensaje(siguiente);
    previsualizarTono(siguiente);
  };

  return { tono, elegir };
}

type MessageSound = ReturnType<typeof useMessageSound>;

function SoundItems({ tono, elegir }: MessageSound) {
  return (
    <>
      <Menu.Label>Sonido de mensajes nuevos</Menu.Label>
      {TONOS_MENSAJE.map((t) => (
        <Menu.Item
          key={t.id}
          closeMenuOnClick={false}
          onClick={() => elegir(t.id)}
          leftSection={
            tono === t.id ? <IconCheck size={16} /> : <span style={{ width: 16 }} aria-hidden />
          }
          aria-checked={tono === t.id}
          role='menuitemradio'
        >
          {t.label}
        </Menu.Item>
      ))}
      <Menu.Label style={{ maxWidth: 230, whiteSpace: 'normal' }}>
        Suena solo con {brandName()} abierto, si no está viendo esa conversación.
      </Menu.Label>
    </>
  );
}

/** The options alone, to live inside another menu («Opciones» on phones). */
export function ChatSoundItems() {
  return <SoundItems {...useMessageSound()} />;
}

export default function ChatSoundMenu() {
  const sound = useMessageSound();
  const silencio = sound.tono === 'silencio';

  return (
    <Menu position='bottom-end' withArrow shadow='md' closeOnItemClick={false}>
      <Menu.Target>
        <Tooltip label='Sonido de mensajes nuevos' withArrow>
          <ActionIcon variant='subtle' color='gray' aria-label='Sonido de mensajes nuevos'>
            {silencio ? <IconVolumeOff size={18} /> : <IconVolume size={18} />}
          </ActionIcon>
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown>
        <SoundItems {...sound} />
      </Menu.Dropdown>
    </Menu>
  );
}
