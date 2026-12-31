'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { companyLabel } from '../../../lib/agent-controls/wording';
import { allowedBy, clock, dateLabel, duration, exchangeReason, fullMoment, toldText, type Exchange, type TalkPermission } from '../../../lib/agent-talks/view';
import { Facts } from './parts';
import css from './talks.module.css';

type Texts = { question?: string | null; answer?: string | null; text?: string | null; textUntil: string };

/**
 * One question or one report. Each reading of the texts is recorded, and it marks a report as seen: they load only when
 * the person chose this row (`chosen`) or uses the button, never for the item that a computer opens itself.
 */
export default function ExchangeDetail({ exchange: e, canRead, timeoutSeconds, permissions, openByDefault, chosen, onChosen }: {
  exchange: Exchange; canRead: boolean; timeoutSeconds: number; permissions: TalkPermission[]; openByDefault?: boolean; chosen: boolean;
  /** The choice was used. The same item can open itself later, and that is not a new choice. */
  onChosen: () => void;
}) {
  const [texts, setTexts] = useState<Texts | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | string>('idle');
  const { id } = e;
  const report = e.kind === 'report';
  const reason = exchangeReason(e, timeoutSeconds);
  const hasText = canRead && (!report || e.status === 'received');
  const opened = useRef(false);
  const load = useCallback(async () => {
    opened.current = true;
    setState('loading');
    const res = await fetch('/api/chat/talks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: report ? 'report-text' : 'texts', id }) }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as (Texts & { error?: string }) | null;
    if (!res?.ok || !body) return setState(body?.error || 'No se pudo cargar el texto. Intente de nuevo.');
    setTexts(body);
    setState('idle');
  }, [id, report]);
  // One choice is one record, also when React runs the effect two times in development.
  useEffect(() => {
    if (!chosen) return;
    onChosen();
    if (hasText && !opened.current) void load();
  }, [chosen, onChosen, hasText, load]);
  const none = <span style={{ color: 'var(--talk-muted)' }}>No hay texto guardado.</span>;

  const waiting = state === 'loading' ? <p className={css.sub} role='status'>Cargando…</p> : (
    <>
      {state !== 'idle' && <p className={css.error} role='alert'>{state}</p>}
      <div className={css.foot}>
        <UnstyledButton className={css.primary} onClick={load} data-testid='talks-read'>
          {state !== 'idle' ? 'Intentar de nuevo' : report ? 'Leer el reporte' : 'Leer pregunta y respuesta'}
        </UnstyledButton>
      </div>
    </>
  );
  const closed = `Usted no está en la lista de personas que pueden leer ${report ? 'el reporte' : 'la pregunta y la respuesta'}.`;

  if (e.kind === 'report') {
    const received = e.status === 'received';
    return (
      <>
        <ol className={css.talk} aria-live='polite'>
          <li>
            <h3>{e.fromName} a {e.toName}{e.urgent && <span data-tone='late'> Urgente</span>}</h3>
            <time dateTime={e.at}>{clock(e.at)}</time>
            {!received ? <p className={css.sub}>{'El texto no se guardó.'}</p> : !canRead ? <p className={css.sub}>{closed}</p> : texts ? (
              <>
                <p className={css.said}>{texts.text || 'El texto de este reporte ya se borró.'}</p>
                <p className={css.sub}>Su lectura quedó registrada. Este texto se borra el {dateLabel(texts.textUntil)}.</p>
              </>
            ) : (
              <>
                {waiting}
                <p className={css.sub}>Su lectura quedará registrada.</p>
              </>
            )}
          </li>
          <li>
            <h3>{e.toName}</h3>
            <time dateTime={e.at}>{clock(e.at)}</time>
            <p className={css.said}>{received ? 'Recibido.' : 'No recibido.'}</p>
            <p className={css.sub}>{received ? toldText(e, new Date()) : reason}</p>
          </li>
        </ol>
        <Facts rows={[['En nombre de', e.person || 'Sin identificar'], ['Tema', e.topicLabel], e.company !== null && ['Empresa', companyLabel(e.company)], ['Fecha', fullMoment(e.at)]]} />
      </>
    );
  }

  return (
    <>
      {reason && <p className={css.reason}>{reason}</p>}
      <Facts rows={[
        ['En nombre de', e.person || 'Sin identificar'], ['Tema', e.topicLabel],
        e.company !== null && ['Empresa', companyLabel(e.company)],
        allowedBy(e, permissions, openByDefault),
        ['Fecha', fullMoment(e.at)],
        e.seconds !== null && e.status === 'answered' && ['Duración', duration(e.seconds)],
      ]} />
      {!canRead ? <p className={css.explain} style={{ marginTop: 16 }}>{closed}</p> : texts ? (
        <div className={css.words} aria-live='polite'>
          <h3>{e.fromName} preguntó</h3>
          <p>{texts.question || none}</p>
          <h3>{e.toName} respondió</h3>
          <p>{texts.answer || none}</p>
          <p className={css.explain}>Su lectura quedó registrada. Este texto se borra el {dateLabel(texts.textUntil)}.</p>
        </div>
      ) : (
        <>
          {waiting}
          <p className={css.explain} style={{ marginTop: 8 }}>Su lectura quedará registrada.</p>
        </>
      )}
    </>
  );
}
