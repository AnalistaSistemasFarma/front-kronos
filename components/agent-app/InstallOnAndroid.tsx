'use client';

import { useEffect, useState } from 'react';
import { IconCheck, IconDotsVertical, IconDownload, IconSquarePlus } from '@tabler/icons-react';
import { currentInstallPrompt, onInstallPrompt, takeInstallPrompt } from '../../lib/agent-app/install-prompt';
import Step from './Step';
import css from './agentApp.module.css';

/** Chrome may take a moment to offer the installation. After this time the page shows the written steps. */
const WAIT_MS = 2500;

type State = 'waiting' | 'ready' | 'steps' | 'installing' | 'installed';

/** Installation on the second address: the button of the browser, or the steps when it does not offer it. */
export default function InstallOnAndroid({ displayName }: { displayName: string }) {
  const [state, setState] = useState<State>('waiting');

  useEffect(() => {
    const ready = () => setState((now) => (now === 'waiting' || now === 'steps' ? 'ready' : now));
    const installed = () => setState('installed');
    const stop = onInstallPrompt(ready);
    window.addEventListener('appinstalled', installed);
    if (currentInstallPrompt()) ready();
    const timer = window.setTimeout(() => setState((now) => (now === 'waiting' ? 'steps' : now)), WAIT_MS);
    return () => {
      stop();
      window.removeEventListener('appinstalled', installed);
      window.clearTimeout(timer);
    };
  }, []);

  const install = async () => {
    const event = takeInstallPrompt();
    if (!event) return setState('steps');
    setState('installing');
    try {
      await event.prompt();
      const { outcome } = await event.userChoice;
      setState((now) => (now === 'installed' ? now : outcome === 'accepted' ? 'installing' : 'steps'));
    } catch {
      setState('steps');
    }
  };

  if (state === 'steps') {
    return (
      <ol className={css.steps}>
        <Step number={1} icon={<IconDotsVertical size={26} stroke={1.8} />} hint='Están arriba, a la derecha.'>
          Toque los <strong>tres puntos</strong> de Chrome
        </Step>
        <Step number={2} icon={<IconSquarePlus size={26} stroke={1.8} />} hint='También puede decir «Instalar app».'>
          Elija <strong>Agregar a la pantalla principal</strong>
        </Step>
        <Step number={3} icon={<IconCheck size={26} stroke={1.8} />}>
          Toque <strong>Instalar</strong>
        </Step>
      </ol>
    );
  }
  if (state === 'installed' || state === 'installing') {
    return (
      <p className={css.text} role='status'>
        {state === 'installed'
          ? `Listo. Abra la app de ${displayName} desde su pantalla de inicio.`
          : 'Instalando. Puede tardar unos segundos.'}
      </p>
    );
  }
  return (
    <button type='button' className={css.primary} onClick={install} disabled={state === 'waiting'}>
      <IconDownload size={20} aria-hidden />
      {state === 'waiting' ? 'Preparando la instalación…' : 'Instalar'}
    </button>
  );
}
