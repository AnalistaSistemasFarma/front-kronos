'use client';

import { useState } from 'react';
import Link from 'next/link';
import { UnstyledButton } from '@mantine/core';
import { IconArrowBackUp, IconCheck, IconProgress, IconX } from '@tabler/icons-react';
import PhoneGroup from '../../ui/phone/PhoneGroup';
import shared from '../../ui/phone/phoneScreen.module.css';
import { companyRowStyle } from '../../../lib/ui/companyColors';
import { fechaCortaIso } from '../../../lib/proyectos/cronograma-rules';
import { dateKey, statusGroupOf } from '../../../lib/requests-general/listFilters';
import type { RequestFlow } from '../../../lib/requests-general/flowProgress';
import { GROUP_PREVIEW, groupRequests, phoneGroupOf, progressLine, rowMarkOf, type PhoneGroupKey, type PhoneRequest, type RowMark } from '../../../lib/requests-general/phoneList';
import css from './requestsPhone.module.css';

const TITLES: Record<PhoneGroupKey, string> = { attention: 'Necesitan su atención', progress: 'En curso', closed: 'Cerradas' };
const ORDER: PhoneGroupKey[] = ['attention', 'progress', 'closed'];
const RADIUS = 21;
const LENGTH = 2 * Math.PI * RADIUS;

/** Groups the person changed, kept in this tab so they are the same after coming back from a request. */
const VIEW_KEY = 'kronos:requests-phone-groups';
type GroupView = 'collapsed' | 'all';

function readViews(): Partial<Record<PhoneGroupKey, GroupView>> {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? '{}');
    return saved && typeof saved === 'object' ? (saved as Partial<Record<PhoneGroupKey, GroupView>>) : {};
  } catch {
    return {};
  }
}

function Mark({ mark }: { mark: RowMark }) {
  const steps = mark.kind === 'steps' ? mark : null;
  return (
    <span className={css.mark} data-kind={mark.kind} role={steps ? 'img' : undefined} aria-label={steps ? `${steps.done} de ${steps.total} pasos listos` : undefined} aria-hidden={steps ? undefined : true}>
      <svg className={css.ring} viewBox='0 0 48 48' aria-hidden>
        <circle className={css.track} cx='24' cy='24' r={RADIUS} fill='none' strokeWidth='3' />
        {steps && steps.done > 0 && (
          <circle className={css.arc} cx='24' cy='24' r={RADIUS} fill='none' strokeWidth='3' strokeLinecap='round' strokeDasharray={`${(LENGTH * steps.done) / steps.total} ${LENGTH}`} />
        )}
      </svg>
      {steps && (
        <span>
          {steps.done}/{steps.total}
        </span>
      )}
      {mark.kind === 'returned' && <IconArrowBackUp size={22} />}
      {mark.kind === 'done' && <IconCheck size={22} />}
      {mark.kind === 'cancelled' && <IconX size={22} />}
      {mark.kind === 'unknown' && <IconProgress size={22} />}
    </span>
  );
}

function secondLine(request: PhoneRequest, flow: RequestFlow | undefined, thisYear: number): string {
  const group = phoneGroupOf(request);
  if (group === 'attention') return 'Devuelta. Corrija y reabra';
  if (group === 'progress') return progressLine(request, flow);
  const closedOn = dateKey(request.date_resolution);
  const state = statusGroupOf(request.id_status_case, request.status) === 'cancelled' ? 'Cancelada' : 'Resuelta';
  return closedOn ? `${state} el ${shortDate(closedOn, thisYear)}` : state;
}

const shortDate = (day: string, thisYear: number) => fechaCortaIso(day, thisYear).replace('.', '');

export default function RequestsPhoneList<T extends PhoneRequest>({
  requests,
  flows,
  searching,
  filtering,
  companyColors,
  hrefOf,
  onOpen,
}: {
  /** Already searched and filtered, newest first. */
  requests: T[];
  flows: Record<number, RequestFlow>;
  searching: boolean;
  filtering: boolean;
  companyColors: boolean;
  hrefOf: (request: T) => string;
  /** Receives the requests in the order of the screen, for «Anterior / Siguiente» in the detail. */
  onOpen: (request: T, inOrder: T[]) => void;
}) {
  const [views, setViews] = useState(readViews);
  const thisYear = new Date().getFullYear();
  const groups = groupRequests(requests);
  const inOrder = ORDER.flatMap((key) => groups[key]);

  const change = (key: PhoneGroupKey, view: GroupView | undefined) => {
    const next = { ...views, [key]: view };
    setViews(next);
    try {
      sessionStorage.setItem(VIEW_KEY, JSON.stringify(next));
    } catch {
      // Without storage the choice lasts until the page closes.
    }
  };

  return (
    <div className={shared.agenda} data-testid='mis-solicitudes-mobile-list'>
      {ORDER.filter((key) => groups[key].length > 0).map((key) => {
        const all = groups[key];
        const open = searching || filtering || views[key] !== 'collapsed';
        const complete = searching || views[key] === 'all' || all.length <= GROUP_PREVIEW[key];
        return (
          <PhoneGroup
            key={key}
            title={TITLES[key]}
            count={String(all.length)}
            open={open}
            onToggle={searching || filtering ? undefined : () => change(key, open ? 'collapsed' : undefined)}
            testId={`requests-${key}`}
          >
            {(complete ? all : all.slice(0, GROUP_PREVIEW[key])).map((request) => {
              const flow = flows[request.id];
              const tint = companyRowStyle(request.company, companyColors);
              const day = dateKey(request.created_at);
              return (
                <Link
                  key={request.id}
                  href={hrefOf(request)}
                  prefetch={false}
                  onClick={() => onOpen(request, inOrder)}
                  className={`${css.row}${tint.background ? ` ${css.tinted}` : ''}`}
                  style={tint}
                  data-testid='request-row'
                >
                  <Mark mark={rowMarkOf(request, flow)} />
                  <span className={css.main}>
                    <span className={css.subject}>{request.subject}</span>
                    <span className={css.line} data-returned={key === 'attention' ? 'true' : undefined}>
                      {secondLine(request, flow, thisYear)}
                    </span>
                    <span className={css.facts}>
                      {[request.consecutive ? `${request.consecutive} · #${request.id}` : `#${request.id}`, request.company, day && shortDate(day, thisYear)].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </Link>
              );
            })}
            {!searching && all.length > GROUP_PREVIEW[key] && (
              <UnstyledButton className={shared.textButton} onClick={() => change(key, complete ? undefined : 'all')}>
                {complete ? 'Ver menos' : `Ver las ${all.length}`}
              </UnstyledButton>
            )}
          </PhoneGroup>
        );
      })}
    </div>
  );
}
