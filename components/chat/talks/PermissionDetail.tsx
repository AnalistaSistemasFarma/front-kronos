'use client';

import { UnstyledButton } from '@mantine/core';
import { companyLabel } from '../../../lib/agent-controls/wording';
import { active, companiesText, dateLabel, defaultPerDay, expired, fullMoment, isWide, type TalkPermission, type TalkTopic } from '../../../lib/agent-talks/view';
import { Facts, Switch } from './parts';
import css from './talks.module.css';

export default function PermissionDetail({ permission: p, topics, now, count, canEdit, busy, openByDefault, onTopic, onEdit, onToggle, onDefault, onConversations }: {
  permission: TalkPermission;
  topics: TalkTopic[];
  now: Date;
  /** Conversations of this pair in the loaded list. */
  count: number;
  canEdit: boolean;
  busy: boolean;
  /** A pair without a permission is open. */
  openByDefault: boolean;
  onTopic: (topic: TalkTopic) => void;
  onEdit: () => void;
  onToggle: () => void;
  onDefault: () => void;
  onConversations: () => void;
}) {
  const everyone = p.to === null;
  const changed = <>{p.changedBy}<br />{fullMoment(p.changedAt)}</>;
  const see = count > 0 && <UnstyledButton onClick={onConversations}>{count === 1 ? 'Ver 1 conversación' : `Ver ${count} conversaciones`}</UnstyledButton>;

  if (p.blocked) {
    return (
      <>
        <p className={css.reason}>
          {everyone ? `${p.fromName} no puede preguntar a ningún agente.` : `${p.fromName} no puede preguntar a ${p.toName}.`} La pregunta se rechaza y nadie recibe una solicitud.
        </p>
        {openByDefault && !everyone && canEdit && <p className={css.explain}>Al quitar el bloqueo queda abierto por defecto: todos los temas y todas las empresas.</p>}
        <Facts rows={[['Último cambio', changed]]} />
        <div className={css.foot}>
          {see}
          {canEdit && <UnstyledButton className={css.primary} disabled={busy} onClick={onToggle}>Quitar bloqueo</UnstyledButton>}
        </div>
      </>
    );
  }

  const until = p.endsAt === null ? 'Sin fecha' : dateLabel(p.endsAt);
  const today = `${p.today} de ${p.maxPerDay}`;
  const isOn = (t: TalkTopic) => p.topics.some((g) => g.topic === t.id);
  // "All topics" does not include the ones that need their own permission, except when it says the same as the default.
  const wide = openByDefault && !everyone && isWide(p);
  const shown = wide ? [] : p.allTopics ? topics.filter((t) => t.explicit) : topics;
  const companies = companiesText(p, topics, companyLabel);
  return (
    <>
      {expired(p, now) && <p className={css.reason}>Este permiso venció. {p.toName} no responde{canEdit ? ' hasta que usted elija otra fecha' : ''}.</p>}
      {p.allTopics && active(p, now) && <p className={css.reason}>{p.fromName} puede preguntarle sobre todos los temas.</p>}
      {shown.length > 0 && !p.allTopics && <h3 className={css.heading}>Temas que {p.toName} responde</h3>}
      {shown.length > 0 && active(p, now) && <p className={css.explain}>{p.allTopics ? `Estos temas necesitan permiso propio. Apagados, ${p.toName} no los responde.` : 'Una pregunta sobre un tema apagado se rechaza.'}</p>}
      {shown.length > 0 && (
        <ul className={css.topics}>
          {shown.map((t) => (
            <li key={t.id}>
              {t.label}
              {canEdit ? <Switch on={isOn(t)} label={t.label} busy={busy} onFlip={() => onTopic(t)} /> : <span>{isOn(t) ? 'Permitido' : 'Apagado'}</span>}
            </li>
          ))}
        </ul>
      )}
      <Facts rows={[companies !== null && !p.allTopics && ['Empresa', companies], ['Preguntas hoy', today], ['Vence', until], ['Último cambio', changed]]} />
      {(see || canEdit) && (
        <div className={css.foot}>
          {see}
          {canEdit && openByDefault && !everyone && !(wide && p.maxPerDay === defaultPerDay(true)) && <UnstyledButton disabled={busy} onClick={onDefault}>Volver a Abierto por defecto</UnstyledButton>}
          {canEdit && <UnstyledButton className={css.primary} onClick={onEdit}>Cambiar límites</UnstyledButton>}
        </div>
      )}
    </>
  );
}
