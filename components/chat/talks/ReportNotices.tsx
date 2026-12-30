'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { UnstyledButton } from '@mantine/core';
import { companyLabel } from '../../../lib/agent-controls/wording';
import { needsRefresh, nextState, readAnswer, type NoticeState } from '../../../lib/agent-talks/notice-states';
import { deliveryText, looksLikeNotice, type NoticeReport, type ReportNotice, type SentReport } from '../../../lib/agent-talks/notice-text';
import { clock, moment } from '../../../lib/agent-talks/view';
import type { ChatMessageDto } from '../../../lib/chat/client';
import css from './talks.module.css';

export interface Shared { of: Map<number, NoticeState>; sent: SentReport[]; retry: () => void; seen: (idMessage: number, report: number) => Promise<boolean> }
export const Notices = createContext<Shared>({ of: new Map(), sent: [], retry: () => {}, seen: async () => false });
const NO_REPORTS: SentReport[] = [];
const NO_STATES = new Map<number, NoticeState>();
/** How often the sender's state is read again. Only while something can still change. */
const EVERY = 15_000;
/** How often the texts on the screen are read again, so a text that ended or a removed access leaves an open tab. */
const REFRESH = 60_000;
/** A request without an answer counts as failed. */
const WAIT_MS = 15_000;
/** The text is in front of the person for this time: then it counts as seen. */
const LOOK_MS = 1_000;
const PER_CALL = 100;
/** A longer text starts closed. The review of the day shows less, because the person already got each report. */
const SHORT = { new: 420, summary: 140 };

const canBeNotice = (m: Pick<ChatMessageDto, 'id' | 'role' | 'body'>) => m.role === 'agent' && m.id > 0 && looksLikeNotice(m.body);

/** The last message that is part of the talk. A notice does not answer the person. */
export function useLastTalkMessage(messages: ChatMessageDto[]): ChatMessageDto | undefined {
  const { of } = useContext(Notices);
  return messages.findLast((m) => {
    const state = of.get(m.id);
    return state !== 'line' && state !== 'refused' && typeof state !== 'object';
  });
}

/** Loads the texts of the reports that this chat mentions, which are never in the messages, and the state of the reports sent from this chat. */
export function ReportNoticesProvider({ enabled, idConversation, messages, children }: { enabled: boolean; idConversation: number | null; messages: ChatMessageDto[]; children: ReactNode }) {
  const [of, setOf] = useState<Map<number, NoticeState>>(() => new Map());
  const asked = useRef(new Set<number>());
  /** When the server last gave each message. */
  const readAt = useRef(new Map<number, number>());
  const ids = enabled ? messages.filter(canBeNotice).map((m) => m.id).join(',') : '';
  const shown = enabled ? [...of].filter(([, s]) => needsRefresh(s)).map(([id]) => id).join(',') : '';

  const load = useCallback(async (wanted: number[], again = false) => {
    if (wanted.length === 0) return;
    wanted.forEach((id) => asked.current.add(id));
    const put = (state: (id: number, before: NoticeState | undefined) => NoticeState) => setOf((all) => new Map([...all, ...wanted.map((id): [number, NoticeState] => [id, state(id, all.get(id))])]));
    if (!again) put(() => 'loading');
    const start = Date.now();
    const res = await fetch(`/api/chat/report-notices?messages=${wanted.join(',')}`, { cache: 'no-store', signal: AbortSignal.timeout(WAIT_MS) }).catch(() => null);
    const answer = await readAnswer(res);
    if (typeof answer === 'object') wanted.forEach((id) => readAt.current.set(id, start));
    const now = Date.now();
    const ages = new Map(wanted.map((id) => [id, now - (readAt.current.get(id) ?? 0)]));
    put((id, before) => nextState(id, before, answer, ages.get(id)!));
  }, []);

  useEffect(() => {
    const wanted = ids.split(',').map(Number).filter((id) => id > 0 && !asked.current.has(id));
    for (let i = 0; i < wanted.length; i += PER_CALL) void load(wanted.slice(i, i + PER_CALL));
  }, [ids, load]);

  useEffect(() => {
    if (shown === '') return;
    const all = shown.split(',').map(Number);
    const read = () => {
      if (document.hidden) return;
      for (let i = 0; i < all.length; i += PER_CALL) void load(all.slice(i, i + PER_CALL), true);
    };
    const timer = setInterval(read, REFRESH);
    document.addEventListener('visibilitychange', read);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', read);
    };
  }, [shown, load]);

  const seen = useCallback(async (idMessage: number, report: number) => {
    const res = await fetch('/api/chat/report-notices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seen: [{ message: idMessage, report }] }) }).catch(() => null);
    return res?.ok ?? false;
  }, []);
  // A new message of the agent can be the answer after a report.
  const sent = useSentReports(enabled ? idConversation : null, messages.at(-1)?.id ?? 0);

  const value = useMemo(() => ({ of: enabled ? of : NO_STATES, sent: enabled ? sent : NO_REPORTS, seen, retry: () => void load([...of].filter(([, s]) => s === 'failed').map(([id]) => id)) }), [enabled, of, sent, seen, load]);
  return <Notices.Provider value={value}>{children}</Notices.Provider>;
}

function useSentReports(idConversation: number | null, lastMessage: number): SentReport[] {
  const [sent, setSent] = useState(NO_REPORTS);
  const changes = sent.some((s) => s.seenAt === null && (s.state === 'told' || s.state === 'waiting' || s.state === 'late'));
  useEffect(() => {
    if (idConversation === null) return;
    let live = true;
    const load = async () => {
      if (document.hidden) return;
      const res = await fetch(`/api/chat/report-notices?sent=${idConversation}`, { cache: 'no-store' }).catch(() => null);
      const body = res?.ok ? ((await res.json().catch(() => null)) as { sent?: SentReport[] } | null) : null;
      if (live && body?.sent) setSent(body.sent.length === 0 ? NO_REPORTS : body.sent);
    };
    void load();
    const timer = changes ? setInterval(() => void load(), EVERY) : undefined;
    const back = () => void load();
    document.addEventListener('visibilitychange', back);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [idConversation, lastMessage, changes]);
  return sent;
}

/** Below the message of the person: what happened with the report that the agent sent for this message. */
export function SentReports({ idMessage }: { idMessage: number }) {
  const { sent } = useContext(Notices);
  const mine = sent.filter((s) => s.idMessage === idMessage);
  if (mine.length === 0) return null;
  return (
    <div className={css.sent} data-testid='sent-reports' aria-live='polite'>
      {mine.map((s) => {
        const { title, detail } = deliveryText(s);
        const failed = s.state !== 'told' && s.state !== 'waiting' && s.state !== 'late';
        return (
          <section key={s.id}>
            <h3 data-tone={failed ? 'refused' : undefined}>{title}</h3>
            {detail && <p>{detail}</p>}
            <p className={css.sub}>Reporte {s.id}, {clock(s.at)}{s.seenAt !== null && <strong>Visto, {clock(s.seenAt)}</strong>}</p>
          </section>
        );
      })}
    </div>
  );
}

/** Calls `onLook` once, when a good part of the element stays on the screen of an open tab. */
function useLook(onLook: (() => Promise<boolean>) | null) {
  const ref = useRef<HTMLParagraphElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const box = ref.current;
    if (!box || !onLook || done.current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inView = false;
    const check = () => {
      clearTimeout(timer);
      if (!inView || document.hidden || done.current) return;
      timer = setTimeout(async () => {
        done.current = true;
        done.current = await onLook();
      }, LOOK_MS);
    };
    const observer = new IntersectionObserver(([e]) => {
      inView = e.isIntersecting && (e.intersectionRatio >= 0.6 || e.intersectionRect.height >= innerHeight * 0.4);
      check();
    }, { threshold: [0, 0.2, 0.4, 0.6, 0.8, 1] });
    observer.observe(box);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', check);
    };
  }, [onLook]);
  return ref;
}

/** The body of a message. A notice shows its reports; any other message, or a notice without access, shows `children`. */
export function NoticeBody({ message, children }: { message: ChatMessageDto; children: ReactNode }) {
  const { of, retry } = useContext(Notices);
  const state = of.get(message.id);
  if (state === undefined || state === 'none' || state === 'line' || state === 'refused') return children;
  if (state === 'loading' || state === 'failed') {
    return (
      <div className={css.notice}>
        {children}
        {state === 'loading' ? <p className={css.sub} role='status'>Cargando el texto…</p> : (
          <p className={css.error} role='alert'>
            No se pudo cargar el texto. <UnstyledButton className={css.textButton} onClick={retry}>Intentar de nuevo</UnstyledButton>
          </p>
        )}
      </div>
    );
  }
  return <Reports notice={state} />;
}

function Reports({ notice: { idMessage, reports, kind } }: { notice: ReportNotice }) {
  const only = kind === 'new' && reports.length === 1 ? reports[0] : null;
  return (
    <div className={css.notice} data-testid='report-notice'>
      <h3>{only ? `${only.urgent ? 'Reporte urgente' : 'Nuevo reporte'} de ${only.fromName}` : kind === 'summary' ? 'Resumen de los reportes' : `${reports.length} reportes nuevos`}</h3>
      {only ? <Words idMessage={idMessage} report={only} limit={SHORT.new} byline={`Enviado por ${only.person}`} /> : (
        <ol>
          {reports.map((r) => (
            <li key={r.id}>
              <h4>{r.fromName}{r.urgent && <span data-tone='late'> Urgente</span>}</h4>
              <Words idMessage={idMessage} report={r} limit={SHORT[kind]} byline={`${r.person}, ${moment(r.at, new Date())}`} />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Words({ idMessage, report: r, limit, byline }: { idMessage: number; report: NoticeReport; limit: number; byline: string }) {
  const [all, setAll] = useState(false);
  const { seen } = useContext(Notices);
  const long = r.text !== null && r.text.length > limit + 60;
  const look = useCallback(() => seen(idMessage, r.id), [seen, idMessage, r.id]);
  // A cut text is not a read text.
  const ref = useLook(r.text === null || (long && !all) ? null : look);
  return (
    <>
      <p className={css.sub}>{byline}. {r.topicLabel}{r.company !== null && `, ${companyLabel(r.company)}`}. N.º{'\u00a0'}{r.id}</p>
      {r.text === null ? <p className={css.sub}>{r.hidden ? 'El texto contiene datos personales protegidos. No se muestra.' : 'El texto de este reporte ya se borró.'}</p> : (
        <p ref={ref} className={css.said}>{long && !all ? `${r.text.slice(0, limit).replace(/\s+\S*$/, '')}…` : r.text}</p>
      )}
      {long && <UnstyledButton className={css.textButton} aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Ver menos' : 'Leer completo'}</UnstyledButton>}
    </>
  );
}
