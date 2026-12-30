'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { companyLabel } from '../../../lib/agent-controls/wording';
import { cardResult, cardsFor, deadline, moment, type CardChoice, type TalkCardDto } from '../../../lib/agent-talks/view';
import { Facts } from './parts';
import css from './talks.module.css';

const EVERY = 30_000;
type Decided = { id: number; title: string; note: string };

/**
 * Questions of other agents that wait for the person of this agent. The server sends a card only to that person and decides again
 * who presses the button. Nothing written in the chat decides a card.
 */
export default function TalkCards({ agentCode }: { agentCode: string }) {
  const [cards, setCards] = useState<TalkCardDto[]>([]);
  const [decided, setDecided] = useState<Decided | null>(null);
  const off = useRef(false);

  const load = useCallback(async () => {
    if (off.current || document.hidden) return;
    const res = await fetch('/api/chat/talk-cards', { cache: 'no-store' }).catch(() => null);
    // The feature is off on this server: stop asking.
    if (res?.status === 404) off.current = true;
    if (!res?.ok) return;
    const body = (await res.json().catch(() => null)) as { cards?: TalkCardDto[] } | null;
    if (body) setCards(cardsFor(body.cards, agentCode));
  }, [agentCode]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), EVERY);
    const back = () => void load();
    document.addEventListener('visibilitychange', back);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [load]);

  return (
    <div aria-live='polite' data-testid='talk-cards' className={cards.length || decided ? css.cards : undefined}>
      {decided && (
        <section className={css.card}>
          <h2>{decided.title}</h2>
          <p className={css.explain} style={{ margin: '4px 0 0' }}>{decided.note}</p>
        </section>
      )}
      {cards.map((card) => (
        <TalkCard
          key={card.id} card={card} onStale={load}
          onDecided={(choice) => {
            setCards((all) => all.filter((c) => c.id !== card.id));
            const at = moment(new Date().toISOString(), new Date());
            setDecided({ id: card.id, title: cardResult[choice], note: `${card.fromName} preguntó sobre ${card.topicLabel}. ${at.charAt(0).toUpperCase()}${at.slice(1)}.` });
          }}
        />
      ))}
    </div>
  );
}

function TalkCard({ card, onDecided, onStale }: { card: TalkCardDto; onDecided: (choice: CardChoice) => void; onStale: () => Promise<void> }) {
  const [all, setAll] = useState(false);
  const [sending, setSending] = useState<CardChoice | null>(null);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const [first, ...others] = card.questions;
  // The decision covers every question of the card, so the person must see them all first.
  const hidden = !all && others.length > 0;

  const decide = async (choice: CardChoice) => {
    if (busy.current) return;
    if (hidden && choice !== 'no') return setAll(true);
    busy.current = true;
    setSending(choice);
    setError('');
    const res = await fetch('/api/chat/talk-cards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ card: card.id, hash: card.hash, choice }) }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { error?: string } | null;
    busy.current = false;
    setSending(null);
    if (res?.ok) return onDecided(choice);
    setError(body?.error || 'No se guardó su decisión. Intente de nuevo.');
    if (res?.status === 409 || res?.status === 404) await onStale();
  };
  const button = (choice: CardChoice, label: string) => (
    <UnstyledButton className={choice === 'once' ? css.primary : undefined} disabled={sending !== null} onClick={() => void decide(choice)} data-testid={`talk-card-${choice}`}>
      {sending === choice ? 'Guardando…' : label}
    </UnstyledButton>
  );

  return (
    <section className={css.card} data-testid={`talk-card-${card.id}`}>
      <h2>{hidden || others.length === 0 ? `${card.fromName} me hizo esta pregunta. ¿Desea que le responda?` : `${card.fromName} me hizo estas preguntas. ¿Desea que le responda?`}</h2>
      <blockquote>{first.text}</blockquote>
      {all && others.map((q) => <blockquote key={q.id}>{q.text}</blockquote>)}
      {hidden && (
        <UnstyledButton className={css.textButton} onClick={() => setAll(true)}>
          {others.length === 1 ? 'Ver 1 pregunta más de este tema' : `Ver ${others.length} preguntas más de este tema`}
        </UnstyledButton>
      )}
      <Facts rows={[
        ['En nombre de', [...new Set(card.questions.map((q) => q.person).filter(Boolean))].join(', ') || 'Sin identificar'],
        ['Tema', card.topicLabel], card.company !== null && ['Empresa', companyLabel(card.company)],
      ]} />
      <div className={css.stack}>
        {button('once', others.length ? 'Responder estas veces' : 'Responder esta vez')}
        {card.canAlways && button('always', 'Permitir siempre este tema')}
        {button('no', 'No compartir')}
      </div>
      {error && <p className={css.error} role='alert'>{error}</p>}
      <p className={css.sub} style={{ margin: 0 }}>Si no decide antes de {deadline(card.expiresAt, new Date())}, no se comparte.</p>
    </section>
  );
}
