'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { IconCheck, IconCopy, IconShare2, IconSquarePlus, IconX } from '@tabler/icons-react';
import { AGENT_APP_FROM_MENU, agentAppChatPath, agentAppInstallPath } from '../../lib/agent-app/paths';
import { agentAppPlatform, isSafariOnIos, isStandaloneWindow, type AgentAppPlatform } from '../../lib/agent-app/platform';
import css from './agentApp.module.css';

interface Props {
  code: string;
  displayName: string;
  /** Name under the icon. */
  appName: string;
  iconSrc: string;
  initialPlatform: AgentAppPlatform;
}

function Step({ number, icon, hint, children }: { number: number; icon: ReactNode; hint?: string; children: ReactNode }) {
  return (
    <li className={css.step}>
      <span className={css.stepNumber} aria-hidden>
        {number}
      </span>
      <span className={css.stepText}>
        {children}
        {hint && <span className={css.stepHint}>{hint}</span>}
      </span>
      <span className={css.stepIcon} aria-hidden>
        {icon}
      </span>
    </li>
  );
}

/** Page `/a/<code>/install`: how to leave the chat of one agent on the home screen. */
export default function InstallAgentApp({ code, displayName, appName, iconSrc, initialPlatform }: Props) {
  const [platform, setPlatform] = useState(initialPlatform);
  const [safari, setSafari] = useState(true);
  const [insideMainApp, setInsideMainApp] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const chatPath = agentAppChatPath(code);

  useEffect(() => {
    const fromMenu = new URLSearchParams(window.location.search).get('from') === AGENT_APP_FROM_MENU;
    if (isStandaloneWindow()) {
      // The main app is installed and this page opened inside it: there the phone cannot install another app.
      if (fromMenu) setInsideMainApp(true);
      // An iPhone that could not read the manifest starts the agent app here: go on to its chat.
      else window.location.replace(chatPath);
    }
    // The iPhone may save the address on screen as the start page, so it must not carry the parameter.
    if (fromMenu) window.history.replaceState(null, '', agentAppInstallPath(code));
    setPlatform(agentAppPlatform(navigator.userAgent, navigator.maxTouchPoints));
    setSafari(isSafariOnIos(navigator.userAgent));
  }, [chatPath, code]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(new URL(agentAppInstallPath(code), window.location.origin).href);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  const copyButton = (
    <>
      <button type='button' className={css.primary} onClick={copyLink}>
        {copyState === 'copied' ? <IconCheck size={20} aria-hidden /> : <IconCopy size={20} aria-hidden />}
        {copyState === 'copied' ? 'Enlace copiado' : 'Copiar enlace'}
      </button>
      <p className={css.note} role='status'>
        {copyState === 'copied' && platform === 'ios' && 'Ahora abra Safari y péguelo en la barra de direcciones.'}
        {copyState === 'failed' && 'No se pudo copiar. Intente de nuevo.'}
      </p>
    </>
  );

  let content: ReactNode;
  if (platform === 'ios' && !insideMainApp) {
    content = (
      <>
        <ol className={css.steps}>
          <Step
            number={1}
            icon={<IconShare2 size={26} stroke={1.8} />}
            hint={safari ? 'Si no lo ve, toque primero los tres puntos de Safari.' : 'Si no lo ve, toque primero el menú del navegador.'}
          >
            Toque <strong>Compartir</strong>
          </Step>
          <Step number={2} icon={<IconSquarePlus size={26} stroke={1.8} />} hint='Baje en la lista para encontrarlo.'>
            Elija <strong>Agregar a Inicio</strong>
          </Step>
          <Step number={3} icon={<IconCheck size={26} stroke={1.8} />}>
            Active <strong>Abrir como app web</strong> y toque <strong>Agregar</strong>
          </Step>
        </ol>
        <p className={css.note}>La primera vez, la app de {displayName} puede pedirle iniciar sesión.</p>
      </>
    );
  } else if (platform === 'ios') {
    content = (
      <>
        <p className={css.text}>
          En iPhone, la instalación se hace desde Safari. Copie el enlace, péguelo en Safari y siga los tres pasos que verá allí.
        </p>
        {copyButton}
      </>
    );
  } else if (platform === 'android') {
    content = <p className={css.text}>Por ahora, esta app solo se puede instalar en iPhone.</p>;
  } else {
    content = (
      <>
        <p className={css.text}>La app de {displayName} se instala desde el celular. Abra este enlace allí.</p>
        {copyButton}
      </>
    );
  }

  return (
    <main className={css.page}>
      <div className={css.titleRow}>
        <h1 className={css.title}>Instalar app de {displayName}</h1>
        {/* Full page load: the chat takes the whole screen and changes the page around it. */}
        <a className={css.close} href={`/process/chat?agent=${encodeURIComponent(code)}`} aria-label={`Cerrar y volver al chat con ${displayName}`}>
          <IconX size={24} aria-hidden />
        </a>
      </div>
      <div className={css.preview}>
        <span className={css.app}>
          {/* eslint-disable-next-line @next/next/no-img-element -- signed address, already in its final size */}
          <img className={css.icon} src={iconSrc} alt='' width={72} height={72} />
          <span className={css.appName}>{appName}</span>
        </span>
        <p className={css.text}>Así se verá en su pantalla de inicio.</p>
      </div>
      {content}
    </main>
  );
}
