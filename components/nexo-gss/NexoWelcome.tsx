'use client';

/**
 * Nexo GSS welcome (2026-12-09): shown once per browser session when the Nexo GSS module is opened
 * from SynerLink. It greets the user, draws the SynerLink → Nexo GSS → SAP bridge and runs a LIVE
 * check against /api/api-sap-status (is Nexo answering, is it protected). Display only.
 *
 * Interactive: the card tilts and its glow follows the pointer; hovering a node explains it.
 * Closes with «Entrar», Escape, a click outside, or by itself a moment after the checks finish
 * (not while the pointer is over the card). With prefers-reduced-motion there is no tilt and no
 * moving parts.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { IconAlertTriangle, IconCheck, IconLoader2, IconShieldLock, IconPlugConnected, IconSparkles } from '@tabler/icons-react';
import { API_SAP_INFO_URL } from '@/lib/api-sap-status/servers';
import s from './nexoWelcome.module.css';
import { brandName, brandText } from '../../lib/brand/config';

const SEEN_KEY = 'nexo-gss-welcome-seen';
const AUTO_CLOSE_MS = 2600;
const CHECK_TIMEOUT_MS = 6000;

type StepState = 'pending' | 'ok' | 'warn';

type Step = { key: 'connect' | 'protect' | 'ready'; label: string; state: StepState; detail?: string };

type StatusResponse = {
  verdict?: { tone?: string };
  servers?: Array<{ ok: boolean; inUse: boolean; latencyMs: number | null; guardStatus: number | null }>;
};

const NODES = [
  { key: 'synerlink', label: brandName(), hint: 'Desde aquí se da y se quita el acceso.' },
  { key: 'nexo', label: 'Nexo GSS', hint: 'Revisa quién pregunta y le muestra solo lo que le toca.' },
  { key: 'sap', label: 'SAP', hint: 'Los datos. Nexo solo lee: no cambia nada.' },
] as const;

function firstName(name: string | null | undefined): string {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? '';
  return first ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : '';
}

export default function NexoWelcome() {
  const { data: session } = useSession();
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [hoverNode, setHoverNode] = useState<string | null>(null);
  const [steps, setSteps] = useState<Step[]>([
    { key: 'connect', label: 'Conectando con Nexo GSS', state: 'pending' },
    { key: 'protect', label: 'Revisando que esté protegido', state: 'pending' },
    { key: 'ready', label: 'Preparando su panel', state: 'pending' },
  ]);
  const cardRef = useRef<HTMLDivElement>(null);
  const pointerInside = useRef(false);
  const closeTimer = useRef<number | null>(null);

  // Once per browser session.
  useEffect(() => {
    try {
      if (sessionStorage.getItem(SEEN_KEY) === '1') return;
      sessionStorage.setItem(SEEN_KEY, '1');
    } catch {
      // Storage blocked: show it anyway.
    }
    setOpen(true);
  }, []);

  const close = useCallback(() => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    setClosing(true);
    window.setTimeout(() => setOpen(false), 320);
  }, []);

  const setStep = (key: Step['key'], state: StepState, detail?: string) =>
    setSteps((prev) => prev.map((st) => (st.key === key ? { ...st, state, detail } : st)));

  // Live check (the same snapshot the «Estado» tab uses; the server shares it every 15 s).
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
    const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

    (async () => {
      let data: StatusResponse | null = null;
      try {
        const res = await fetch('/api/api-sap-status', { cache: 'no-store', signal: controller.signal });
        if (res.ok) data = (await res.json()) as StatusResponse;
      } catch {
        data = null;
      }
      // Small pauses so each step can be read.
      await wait(450);
      if (cancelled) return;
      const server = data?.servers?.find((x) => x.inUse) ?? data?.servers?.[0];
      if (!data) setStep('connect', 'warn', 'No se pudo revisar ahora; el panel funciona igual.');
      else if (!server) setStep('connect', 'warn', 'No hay servidor configurado.');
      else if (server.ok)
        setStep('connect', 'ok', server.latencyMs != null ? `Responde en ${Math.round(server.latencyMs)} ms` : 'Responde');
      else setStep('connect', 'warn', 'No responde. Revise la pestaña Estado.');

      await wait(450);
      if (cancelled) return;
      if (!server || server.guardStatus == null) setStep('protect', 'warn', 'Sin probar');
      else if (server.guardStatus === 401 || server.guardStatus === 403)
        setStep('protect', 'ok', 'Nadie entra sin permiso');
      else setStep('protect', 'warn', 'Responde sin permiso: avise a Desarrollo');

      await wait(400);
      if (cancelled) return;
      setStep('ready', 'ok', 'Listo');
      closeTimer.current = window.setTimeout(() => {
        if (!pointerInside.current) close();
      }, AUTO_CLOSE_MS);
    })();

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timeout);
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    };
  }, [open, close]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  // Tilt + glow that follow the pointer (CSS variables; disabled with reduced motion in CSS).
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    el.style.setProperty('--nx-x', `${(x * 100).toFixed(1)}%`);
    el.style.setProperty('--nx-y', `${(y * 100).toFixed(1)}%`);
    el.style.setProperty('--nx-rx', `${((0.5 - y) * 6).toFixed(2)}deg`);
    el.style.setProperty('--nx-ry', `${((x - 0.5) * 8).toFixed(2)}deg`);
  };

  const onPointerLeave = () => {
    pointerInside.current = false;
    const el = cardRef.current;
    if (!el) return;
    el.style.setProperty('--nx-rx', '0deg');
    el.style.setProperty('--nx-ry', '0deg');
  };

  if (!open || typeof document === 'undefined') return null;

  const name = firstName(session?.user?.name);
  const allDone = steps.every((st) => st.state !== 'pending');
  const anyWarn = steps.some((st) => st.state === 'warn');
  const hint = NODES.find((n) => n.key === hoverNode)?.hint;

  return createPortal(
    <div
      className={s.backdrop}
      data-closing={closing ? 'true' : undefined}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      role='presentation'
    >
      <div
        ref={cardRef}
        className={s.card}
        role='dialog'
        aria-modal='true'
        aria-labelledby='nexo-welcome-title'
        onPointerMove={onPointerMove}
        onPointerEnter={() => {
          pointerInside.current = true;
        }}
        onPointerLeave={onPointerLeave}
      >
        <span className={s.glow} aria-hidden />

        <div className={s.kicker}>
          <IconSparkles size={14} /> Bienvenido{name ? `, ${name}` : ''}
        </div>
        <h2 id='nexo-welcome-title' className={s.title}>
          Nexo <span className={s.titleAccent}>GSS</span>
        </h2>
        <p className={s.subtitle}>El puente seguro entre {brandName()} y SAP.</p>

        <div className={s.bridge} aria-label={brandText('SynerLink, Nexo GSS y SAP conectados')}>
          {NODES.map((n, i) => (
            <div key={n.key} className={s.bridgeItem}>
              <button
                type='button'
                className={`${s.node} ${n.key === 'nexo' ? s.nodeCenter : ''}`}
                style={{ animationDelay: `${120 + i * 160}ms` }}
                onPointerEnter={() => setHoverNode(n.key)}
                onPointerLeave={() => setHoverNode(null)}
                onFocus={() => setHoverNode(n.key)}
                onBlur={() => setHoverNode(null)}
                aria-describedby='nexo-welcome-hint'
              >
                {n.key === 'nexo' && <span className={s.nodeRing} aria-hidden />}
                <span className={s.nodeLabel}>{n.label}</span>
              </button>
              {i < NODES.length - 1 && (
                <span className={s.link} style={{ animationDelay: `${260 + i * 200}ms` }} aria-hidden>
                  <span className={s.packet} style={{ animationDelay: `${900 + i * 450}ms` }} />
                </span>
              )}
            </div>
          ))}
        </div>
        <p id='nexo-welcome-hint' className={s.hint} aria-live='polite'>
          {hint ?? 'Pase el cursor por cada parte para saber qué hace.'}
        </p>

        <ul className={s.steps} aria-live='polite'>
          {steps.map((st, i) => (
            <li key={st.key} className={s.step} data-state={st.state} style={{ animationDelay: `${500 + i * 140}ms` }}>
              <span className={s.stepIcon} aria-hidden>
                {st.state === 'pending' ? (
                  <IconLoader2 size={15} className={s.spin} />
                ) : st.state === 'ok' ? (
                  <IconCheck size={15} />
                ) : (
                  <IconAlertTriangle size={15} />
                )}
              </span>
              <span className={s.stepLabel}>
                {st.key === 'connect' ? <IconPlugConnected size={14} /> : st.key === 'protect' ? <IconShieldLock size={14} /> : null}
                {st.label}
              </span>
              {st.detail && <span className={s.stepDetail}>{st.detail}</span>}
            </li>
          ))}
        </ul>

        <div className={s.actions}>
          {allDone && anyWarn ? (
            <Link href={`${API_SAP_INFO_URL}#estado`} className={s.secondary} onClick={close}>
              Ver estado
            </Link>
          ) : (
            <button type='button' className={s.secondary} onClick={close}>
              Saltar
            </button>
          )}
          <button type='button' className={s.primary} onClick={close} autoFocus>
            Entrar
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
