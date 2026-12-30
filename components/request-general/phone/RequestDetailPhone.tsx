'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Avatar, Loader, Menu, UnstyledButton } from '@mantine/core';
import { IconChevronRight, IconDots, IconMessage, IconPaperclip, IconTimeline } from '@tabler/icons-react';
import { brandName } from '../../../lib/brand/config';
import { shortMoment, type DetailPosition } from '../../../lib/requests-general/requestDetail';
import ExecutionHistoryPanel from '../../../app/(hub)/process/purchases/ExecutionHistoryPanel';
import PhoneSheet from '../../ui/phone/PhoneSheet';
import PhoneGroup from '../../ui/phone/PhoneGroup';
import { RequestFlowSteps, useRequestFlows } from '../RequestFlow';
import { RequestListNavigator } from '../RequestListNavigator';
import type { DecisionActions } from './useAuthorizationDecision';
import LegalizationCard from '../../legalizations/LegalizationCard';
import AgentSteps from './AgentSteps';
import StepMark from './StepMark';
import css from './requestDetail.module.css';

export type DetailNote = { note: string; createdBy: string | null; createdByImage?: string | null; creation_date?: string | null };

export type DetailAction = { label: string; onClick: () => void; disabled?: boolean };

/**
 * Detail of a request on phones, also used by the page of a task (2026-12-28). It only arranges: the data, the
 * permissions, the dialogs and every call belong to the page and are those of the computer.
 */
export default function RequestDetailPhone({
  requestId,
  nav,
  company,
  consecutive,
  title,
  position,
  highlightTask,
  reason,
  alerts,
  options,
  fileCount,
  notes,
  noteCount,
  conversation,
  composer,
  facts,
  description,
  underDescription,
  panels,
  files,
  related,
  moreFacts,
  editor,
  form,
  primary,
  decision,
  canAttach,
}: {
  requestId: number;
  /** What «Anterior / Siguiente» walks through. */
  nav: { kind: 'request' | 'task'; id: number };
  company: string;
  consecutive?: string | null;
  title: string;
  position: DetailPosition;
  highlightTask?: string | null;
  /** Why it came back, or how it ended. */
  reason?: { label: string; text: string } | null;
  alerts?: ReactNode;
  /** Menu items besides the history. */
  options?: ReactNode;
  fileCount: number;
  notes: DetailNote[];
  noteCount: number;
  conversation: ReactNode;
  composer: ReactNode;
  facts: ReactNode;
  description: string;
  underDescription?: ReactNode;
  /** Purchases, sales, prices, pharmacovigilance: their own cards. */
  panels?: ReactNode;
  files: ReactNode;
  related?: ReactNode;
  moreFacts: ReactNode;
  /** Field being changed. */
  editor: { label: string; content: ReactNode; onClose: () => void } | null;
  /** Dialog of the main action: close the request or change the state of the task. */
  form: { title: string; content: ReactNode; onClose: () => void } | null;
  primary: DetailAction | null;
  /** The person authorizes or rejects here. */
  decision?: DecisionActions | null;
  canAttach: boolean;
}) {
  const [sheet, setSheet] = useState<'notes' | 'steps' | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const filesRef = useRef<HTMLDivElement>(null);
  const lastNoteRef = useRef<HTMLDivElement>(null);
  const { flows } = useRequestFlows([requestId]);
  const flow = flows[requestId];
  const last = notes[notes.length - 1];
  const goToFiles = () => filesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // The conversation opens at its end, and stays there after sending.
  useEffect(() => {
    if (sheet !== 'notes') return;
    const frame = requestAnimationFrame(() => lastNoteRef.current?.scrollIntoView({ block: 'end' }));
    return () => cancelAnimationFrame(frame);
  }, [sheet, noteCount]);

  // «Anterior / Siguiente» keeps the page mounted.
  useEffect(() => {
    setSheet(null);
    setMoreOpen(false);
  }, [nav.id]);

  const mark = position.steps ? { kind: 'steps' as const, ...position.steps } : { kind: position.kind === 'returned' || position.kind === 'done' || position.kind === 'cancelled' ? position.kind : ('unknown' as const) };

  return (
    <div className={css.screen} data-testid='request-detail-phone'>
      <div className={css.meta}>
        <span>{[consecutive, `#${requestId}`, company].filter(Boolean).join(' · ')}</span>
        <RequestListNavigator kind={nav.kind} id={nav.id} compact />
        {menuOpen && createPortal(<div className='chat-menu-catcher' onClick={() => setMenuOpen(false)} aria-hidden />, document.body)}
        <Menu
          opened={menuOpen}
          onChange={setMenuOpen}
          closeOnClickOutside={false}
          position='bottom-end'
          width={264}
          radius={14}
          shadow='md'
          trapFocus={false}
          returnFocus={false}
          menuItemTabIndex={0}
          classNames={{ dropdown: 'chat-phone-menu', item: 'chat-phone-menu__item' }}
        >
          <Menu.Target>
            <UnstyledButton className={css.iconButton} aria-label='Opciones' data-testid='detail-options'>
              <IconDots size={22} aria-hidden />
            </UnstyledButton>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconTimeline size={20} aria-hidden />} onClick={() => setSheet('steps')}>
              Pasos e historial
            </Menu.Item>
            {options}
          </Menu.Dropdown>
        </Menu>
      </div>
      <h1 className={css.title}>{title}</h1>

      <UnstyledButton className={css.position} data-kind={position.kind} onClick={() => setSheet('steps')} data-testid='detail-position'>
        <StepMark mark={mark} />
        <span>
          <b>{position.title}</b>
          {position.detail && <span className={css.muted}>{position.detail}</span>}
        </span>
        <IconChevronRight size={20} className={css.muted} aria-hidden />
      </UnstyledButton>
      {reason && (
        <div className={css.block} data-testid='detail-reason'>
          <span className={css.muted}>{reason.label}</span>
          <p>{reason.text}</p>
        </div>
      )}
      {alerts && <div className={css.panels}>{alerts}</div>}

      <div className={css.quick}>
        <UnstyledButton onClick={goToFiles}>
          <IconPaperclip size={20} aria-hidden />
          <span>
            Archivos <span className={css.muted}>{fileCount}</span>
          </span>
        </UnstyledButton>
        <UnstyledButton onClick={() => setSheet('notes')} data-testid='detail-notes'>
          <IconMessage size={20} aria-hidden />
          <span>
            Notas <span className={css.muted}>{noteCount}</span>
          </span>
        </UnstyledButton>
      </div>

      <div className={css.panels}>
        <LegalizationCard inTask={nav.kind === 'task'} requestId={requestId} />
      </div>
      <AgentSteps requestId={requestId} onOpen={() => setSheet('steps')} />

      {last && position.kind === 'open' && (
        <section>
          <div className={css.heading}>
            <h2>Última nota</h2>
            {noteCount > 1 && (
              <UnstyledButton className={css.link} onClick={() => setSheet('notes')}>
                Ver las {noteCount}
              </UnstyledButton>
            )}
          </div>
          <UnstyledButton className={css.note} onClick={() => setSheet('notes')}>
            <Avatar size={34} radius='xl' src={last.createdByImage || null} name={last.createdBy || brandName()} color='initials' aria-hidden />
            <div>
              <span className={css.muted}>{[last.createdBy || brandName(), shortMoment(last.creation_date)].filter(Boolean).join(' · ')}</span>
              <span className={css.preview}>{last.note}</span>
            </div>
          </UnstyledButton>
        </section>
      )}

      <section>
        <div className={css.heading}>
          <h2>Lo que se pide</h2>
        </div>
        <p className={css.text}>{description}</p>
        {underDescription}
        {facts}
      </section>

      {panels && <div className={css.panels}>{panels}</div>}

      <section className={css.section} ref={filesRef} data-testid='detail-files'>
        <div className={css.heading}>
          <h2>Archivos</h2>
        </div>
        <div className={css.files}>{files}</div>
      </section>

      {related && <div className={css.panels}>{related}</div>}

      <div style={{ marginTop: 12 }}>
        <PhoneGroup title='Más datos' open={moreOpen} onToggle={() => setMoreOpen(!moreOpen)} testId='detail-more'>
          <dl className={css.facts}>{moreFacts}</dl>
        </PhoneGroup>
      </div>

      <div className={css.actions} data-testid='detail-actions'>
        {decision ? (
          <>
            <UnstyledButton className={`${css.secondary} ${css.reject}`} onClick={decision.onReject} disabled={decision.busy} data-testid='detail-reject'>
              Rechazar
            </UnstyledButton>
            <UnstyledButton className={css.primary} onClick={decision.onAuthorize} disabled={decision.busy} data-testid='detail-authorize'>
              {decision.busy ? <Loader size={22} color='currentColor' aria-label='Registrando la decisión' /> : 'Autorizar'}
            </UnstyledButton>
          </>
        ) : primary ? (
          <>
            <UnstyledButton className={css.secondary} onClick={() => setSheet('notes')}>
              Escribir nota
            </UnstyledButton>
            <UnstyledButton className={css.primary} onClick={primary.onClick} disabled={primary.disabled} data-testid='detail-primary'>
              {primary.label}
            </UnstyledButton>
          </>
        ) : (
          <>
            <UnstyledButton className={css.write} onClick={() => setSheet('notes')}>
              Escribir una nota
            </UnstyledButton>
            {canAttach && (
              <UnstyledButton className={css.clip} onClick={goToFiles} aria-label='Adjuntar archivos'>
                <IconPaperclip size={22} aria-hidden />
              </UnstyledButton>
            )}
          </>
        )}
      </div>

      <PhoneSheet opened={sheet === 'notes'} onClose={() => setSheet(null)} title='Notas'>
        <div className={css.conversation}>
          {conversation}
          <div ref={lastNoteRef} />
        </div>
        <div className={css.composer}>{composer}</div>
      </PhoneSheet>

      <PhoneSheet opened={sheet === 'steps'} onClose={() => setSheet(null)} title='Pasos e historial'>
        <div className={css.sheetEnd}>
          {flow && flow.total > 0 && <RequestFlowSteps flow={flow} highlightTask={highlightTask} />}
          <div className={css.heading}>
            <h2>Historial de ejecución</h2>
          </div>
          <ExecutionHistoryPanel requestId={requestId} showTitle={false} />
        </div>
      </PhoneSheet>

      <PhoneSheet opened={editor !== null} onClose={() => editor?.onClose()} title={editor?.label ?? ''}>
        <div className={css.sheetEnd}>{editor?.content}</div>
      </PhoneSheet>

      <PhoneSheet opened={form !== null} onClose={() => form?.onClose()} title={form?.title ?? ''}>
        <div className={css.sheetEnd}>{form?.content}</div>
      </PhoneSheet>
    </div>
  );
}
