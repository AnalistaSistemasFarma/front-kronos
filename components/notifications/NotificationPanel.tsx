'use client';

import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Button, Loader, Switch, UnstyledButton } from '@mantine/core';
import {
  IconAlertTriangle,
  IconArrowBackUp,
  IconAt,
  IconBell,
  IconCalendarDue,
  IconChevronLeft,
  IconCircle,
  IconCircleCheck,
  IconCircleX,
  IconClipboardList,
  IconFileText,
  IconHeadset,
  IconListCheck,
  IconReceipt,
  IconSchool,
  IconSettings,
  IconShieldCheck,
  IconShoppingCart,
  IconWifiOff,
  IconWritingSign,
  IconX,
} from '@tabler/icons-react';
import { notificationParts, type NotificationIconName } from '../../lib/notifications/notificationText';
import { countLabel, groupByDay, rowTime, type NotificationRow } from '../../lib/notifications/notificationGroups';
import { pushDevice, unblockSteps } from '../../lib/push/unblockSteps';
import css from './notificationPanel.module.css';

const ICONS: Record<NotificationIconName, typeof IconBell> = {
  sign: IconWritingSign,
  validate: IconShieldCheck,
  correct: IconArrowBackUp,
  done: IconCircleCheck,
  cancelled: IconCircleX,
  request: IconClipboardList,
  activity: IconListCheck,
  due: IconCalendarDue,
  ticket: IconHeadset,
  invoice: IconReceipt,
  purchase: IconShoppingCart,
  mention: IconAt,
  document: IconFileText,
  reading: IconSchool,
  alert: IconAlertTriangle,
  general: IconBell,
};

export type NotificationView = 'unread' | 'read';

export interface PushSetting {
  subscribed: boolean;
  blocked: boolean;
  loading: boolean;
  onToggle: () => void;
}

export interface NotificationPanelProps {
  phone: boolean;
  view: NotificationView;
  onView: (view: NotificationView) => void;
  rows: NotificationRow[];
  /** Rows of the «Sin leer» tab, also while «Leídas» is on screen. */
  unreadRows: number;
  hasMore: boolean;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onOpen: (row: NotificationRow) => void;
  onPrefetch: (path: string) => void;
  onMark: (row: NotificationRow) => void;
  onMarkAll: () => void;
  /** Text of the last thing marked while it can still be undone. */
  undoText: string | null;
  onUndo: () => void;
  /** Null where the device or the installation has no push: there is no setting to show. */
  push: PushSetting | null;
  onClose: () => void;
}

export default function NotificationPanel(props: NotificationPanelProps) {
  const { phone, view, onView, rows, unreadRows, hasMore, loading, failed, push } = props;
  const [settings, setSettings] = useState(false);
  const days = useMemo(() => groupByDay(rows), [rows]);
  const close = phone && (
    <UnstyledButton className={css.iconButton} aria-label='Cerrar' onClick={props.onClose}>
      <IconX size={24} stroke={1.8} />
    </UnstyledButton>
  );

  if (settings && push) {
    return (
      <div className={css.panel}>
        <div className={css.header}>
          <UnstyledButton className={css.iconButton} aria-label='Volver a las notificaciones' onClick={() => setSettings(false)}>
            <IconChevronLeft size={phone ? 24 : 20} stroke={1.8} />
          </UnstyledButton>
          <h2 className={css.settingsTitle}>{phone ? 'Avisos en este celular' : 'Avisos en este equipo'}</h2>
          {close || <span className={css.iconButton} aria-hidden />}
        </div>
        <PushSettings push={push} phone={phone} />
      </div>
    );
  }

  return (
    <div className={css.panel}>
      <div className={css.header}>
        <h2>Notificaciones</h2>
        {push && (
          <UnstyledButton className={css.iconButton} aria-label='Ajustes de avisos' onClick={() => setSettings(true)}>
            <IconSettings size={phone ? 24 : 20} stroke={1.8} />
          </UnstyledButton>
        )}
        {close}
      </div>
      <div className={css.tabs} role='tablist' aria-label='Notificaciones'>
        <UnstyledButton role='tab' aria-selected={view === 'unread'} className={css.tab} onClick={() => onView('unread')}>
          {unreadRows > 0 ? `Sin leer (${countLabel(unreadRows, hasMore)})` : 'Sin leer'}
        </UnstyledButton>
        <UnstyledButton role='tab' aria-selected={view === 'read'} className={css.tab} onClick={() => onView('read')}>
          Leídas
        </UnstyledButton>
        {view === 'unread' && unreadRows > 0 && (
          <UnstyledButton className={css.textButton} onClick={props.onMarkAll}>
            Marcar todas
          </UnstyledButton>
        )}
      </div>

      {rows.length > 0 ? (
        <div className={css.list} data-undo={props.undoText ? true : undefined}>
          {days.map((day) => (
            <section key={day.label} aria-label={day.label}>
              <h3 className={css.day}>{day.label}</h3>
              <ul className={css.rows}>
                {day.rows.map((row) => (
                  <Row key={row.key} row={row} read={view === 'read'} onOpen={props.onOpen} onPrefetch={props.onPrefetch} onMark={props.onMark} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : loading ? (
        <div className={css.message}>
          <Loader size='sm' mx='auto' aria-label='Cargando notificaciones' />
        </div>
      ) : failed ? (
        <Message icon={<IconWifiOff size={44} stroke={1.6} aria-hidden />} title='No se pudieron cargar' text='Sus notificaciones siguen guardadas. Revise la conexión e intente otra vez.'>
          <Button className={css.retry} onClick={props.onRetry}>
            Reintentar
          </Button>
        </Message>
      ) : view === 'unread' ? (
        <Message icon={<IconCircleCheck size={44} stroke={1.6} aria-hidden />} title='Está al día' text='No tiene notificaciones sin leer.'>
          <UnstyledButton className={css.textButton} onClick={() => onView('read')}>
            Ver las leídas
          </UnstyledButton>
        </Message>
      ) : (
        <Message icon={<IconBell size={44} stroke={1.6} aria-hidden />} title='Nada por aquí' text='Todavía no tiene notificaciones leídas.' />
      )}

      {props.undoText && (
        <div className={css.undo} role='status'>
          <span>{props.undoText}</span>
          <UnstyledButton onClick={props.onUndo}>Deshacer</UnstyledButton>
        </div>
      )}
    </div>
  );
}

function Message({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children?: ReactNode }) {
  return (
    <div className={css.message}>
      {icon}
      <h3>{title}</h3>
      <p>{text}</p>
      {children}
    </div>
  );
}

function Row({
  row,
  read,
  onOpen,
  onPrefetch,
  onMark,
}: {
  row: NotificationRow;
  read: boolean;
  onOpen: (row: NotificationRow) => void;
  onPrefetch: (path: string) => void;
  onMark: (row: NotificationRow) => void;
}) {
  const parts = notificationParts(row.latest);
  const Icon = ICONS[parts.icon];
  const prefetch = () => {
    if (row.path) onPrefetch(row.path);
  };
  const facts = [row.ids.length > 1 ? `${row.ids.length} avisos` : null, parts.reference, rowTime(row.latest.created_at)].filter(Boolean);
  const detail = parts.detail && (
    <span className={css.detail} data-whole={parts.event ? undefined : true}>
      {parts.detail}
    </span>
  );

  return (
    <li className={css.row} data-read={read || undefined} data-testid='notification-row'>
      <UnstyledButton className={css.open} disabled={!row.path} onClick={() => onOpen(row)} onMouseEnter={prefetch} onFocus={prefetch}>
        <span className={css.icon}>
          <Icon size={24} stroke={1.7} aria-hidden />
        </span>
        <span className={css.texts}>
          <span className={css.subject}>{parts.subject}</span>
          {!parts.event && detail}
          <span className={css.facts}>
            {/* The dot stays with what goes before it: a line never starts with one. */}
            {parts.event && (
              <span className={parts.action && !read ? css.action : undefined}>
                {parts.event}
                {'\u00a0·'}
              </span>
            )}
            {facts.map((fact, i) => (
              <Fragment key={fact}>
                {' '}
                <span className={css.fact}>
                  {fact}
                  {i < facts.length - 1 ? ' ·' : ''}
                </span>
              </Fragment>
            ))}
          </span>
          {parts.event && detail}
        </span>
      </UnstyledButton>
      {!read && (
        <UnstyledButton className={css.mark} aria-label={`Marcar como leída: ${parts.subject}`} title='Marcar como leída' onClick={() => onMark(row)}>
          <IconCircle size={24} stroke={1.7} aria-hidden />
        </UnstyledButton>
      )}
    </li>
  );
}

function PushSettings({ push, phone }: { push: PushSetting; phone: boolean }) {
  const { blockedBy, steps } = unblockSteps(
    pushDevice(navigator.userAgent, navigator.maxTouchPoints),
    window.matchMedia('(display-mode: standalone)').matches
  );
  return (
    <div className={css.settings}>
      <div className={css.setting}>
        <div>
          <h3>{phone ? 'Avisar con la app cerrada' : 'Avisar con la página cerrada'}</h3>
          <p>{push.blocked ? blockedBy : phone ? 'Llegan a la pantalla de bloqueo.' : 'Llegan como notificaciones del equipo.'}</p>
        </div>
        <Switch
          size={phone ? 'lg' : 'md'}
          aria-label='Notificaciones push'
          checked={push.subscribed}
          onChange={push.onToggle}
          disabled={push.loading || push.blocked}
        />
      </div>
      {push.blocked && (
        <div className={css.steps}>
          <h3>Para activarlos</h3>
          <ol>
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
