'use client';

import { useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { companyLabel } from '../../../lib/agent-controls/wording';
import { authorizedBy, dateLabel, duration, exchangeReason, fullMoment, toldText, type Exchange } from '../../../lib/agent-talks/view';
import { Facts } from './parts';
import css from './talks.module.css';

type Texts = { question?: string | null; answer?: string | null; text?: string | null; textUntil: string };

/** One question or one report. The texts load only when a reader asks for them, because each reading is recorded. */
export default function ExchangeDetail({ exchange: e, canRead, timeoutSeconds }: { exchange: Exchange; canRead: boolean; timeoutSeconds: number }) {
  const [texts, setTexts] = useState<Texts | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | string>('idle');
  const report = e.kind === 'report';
  const reason = exchangeReason(e, timeoutSeconds);
  const load = async () => {
    setState('loading');
    const res = await fetch('/api/chat/talks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: report ? 'report-text' : 'texts', id: e.id }) }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as (Texts & { error?: string }) | null;
    if (!res?.ok || !body) return setState(body?.error || 'No se pudo cargar el texto. Intente de nuevo.');
    setTexts(body);
    setState('idle');
  };
  const none = <span style={{ color: 'var(--talk-muted)' }}>No hay texto guardado.</span>;

  return (
    <>
      {reason && <p className={css.reason}>{reason}</p>}
      <Facts rows={[
        report && ['Tipo', e.urgent ? 'Reporte urgente' : 'Reporte'],
        ['En nombre de', e.person || 'Sin identificar'], ['Tema', e.topicLabel],
        e.company !== null && ['Empresa', companyLabel(e.company)],
        !report && authorizedBy(e) !== null && ['Autorizó', authorizedBy(e)],
        ['Fecha', fullMoment(e.at)],
        !report && e.seconds !== null && e.status === 'answered' && ['Duración', duration(e.seconds)],
        report && e.status === 'received' && ['Avisado a', toldText(e.told)],
      ]} />
      {!canRead ? (
        <p className={css.explain} style={{ marginTop: 16 }}>Usted no está en la lista de personas que pueden leer {report ? 'el reporte' : 'la pregunta y la respuesta'}.</p>
      ) : texts ? (
        <div className={css.words} aria-live='polite'>
          <h3>{e.fromName} {report ? 'reportó' : 'preguntó'}</h3>
          <p>{(report ? texts.text : texts.question) || none}</p>
          {!report && <h3>{e.toName} respondió</h3>}
          {!report && <p>{texts.answer || none}</p>}
          <p className={css.explain}>Su lectura quedó registrada. Este texto se borra el {dateLabel(texts.textUntil)}.</p>
        </div>
      ) : (
        <>
          {state !== 'idle' && state !== 'loading' && <p className={css.error} role='alert'>{state}</p>}
          <div className={css.foot}>
            <UnstyledButton className={css.primary} disabled={state === 'loading'} onClick={load} data-testid='talks-read'>
              {state === 'loading' ? 'Cargando…' : report ? 'Leer el reporte' : 'Leer pregunta y respuesta'}
            </UnstyledButton>
          </div>
          <p className={css.explain} style={{ marginTop: 8 }}>Su lectura quedará registrada.</p>
        </>
      )}
    </>
  );
}
