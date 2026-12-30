'use client';

import { UnstyledButton } from '@mantine/core';
import { companyLabel } from '../../../lib/agent-controls/wording';
import { active, companiesText, dateLabel, expired, fullMoment, type TalkPermission, type TalkTopic } from '../../../lib/agent-talks/view';
import { Facts, Switch } from './parts';
import css from './talks.module.css';

export default function PermissionDetail({ permission: p, topics, now, count, underGeneral, busy, onTopic, onEdit, onToggle, onBlockOne, onConversations }: {
  permission: TalkPermission;
  topics: TalkTopic[];
  now: Date;
  /** Conversations of this pair in the loaded list. */
  count: number;
  /** The general permission of the same agent already covers this pair. */
  underGeneral: boolean;
  busy: boolean;
  onTopic: (topic: TalkTopic) => void;
  onEdit: () => void;
  onToggle: () => void;
  onBlockOne: () => void;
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
        <Facts rows={[['Último cambio', changed]]} />
        <div className={css.foot}>
          {see}
          <UnstyledButton className={css.primary} disabled={busy} onClick={onToggle}>Quitar bloqueo</UnstyledButton>
        </div>
      </>
    );
  }

  const until = p.endsAt === null ? 'Sin fecha' : dateLabel(p.endsAt);
  const today = `${p.today} de ${p.maxPerDay}`;
  const explicit = topics.filter((t) => t.explicit);
  const switches = (shown: TalkTopic[]) => (
    <ul className={css.topics}>
      {shown.map((t) => (
        <li key={t.id}>
          {t.label}
          <Switch on={p.topics.some((g) => g.topic === t.id)} label={t.label} busy={busy} onFlip={() => onTopic(t)} />
        </li>
      ))}
    </ul>
  );
  if (everyone) {
    return (
      <>
        <Facts rows={[
          ['Agentes', 'Todos, también los nuevos'],
          ['Temas', p.allTopics ? ['Todos', ...topics.filter((t) => t.explicit).map((t) => t.label.toLowerCase())].join(', menos ') : p.topics.map((g) => topics.find((t) => t.id === g.topic)?.label ?? g.topic).join(', ') || 'Ninguno'],
          ['Preguntas hoy', today], ['Vence', until], ['Último cambio', changed],
        ]} />
        <div className={css.foot}>
          <UnstyledButton onClick={onEdit}>Cambiar límites</UnstyledButton>
          <UnstyledButton className={css.primary} onClick={onBlockOne}>Bloquear un agente</UnstyledButton>
        </div>
        {see && <div className={css.foot}>{see}</div>}
      </>
    );
  }

  if (underGeneral) {
    return (
      <>
        <p className={css.reason}>{p.fromName} puede preguntarle sobre todos los temas por su permiso general.</p>
        {explicit.length > 0 && <p className={css.explain}>Estos temas no están en el permiso general. Apagados, {p.toName} no los responde.</p>}
        {explicit.length > 0 && switches(explicit)}
        <Facts rows={[['Preguntas hoy', today], ['Vence', until], ['Último cambio', changed]]} />
        <div className={css.foot}>
          {see}
          <UnstyledButton disabled={busy} onClick={onToggle}>Bloquear</UnstyledButton>
          <UnstyledButton className={css.primary} onClick={onEdit}>Cambiar límites</UnstyledButton>
        </div>
      </>
    );
  }

  const companies = companiesText(p, topics, companyLabel);
  return (
    <>
      {!active(p, now) && expired(p, now) && <p className={css.reason}>Este permiso venció. {p.toName} no responde hasta que usted elija otra fecha.</p>}
      <h3 className={css.heading}>Temas que {p.toName} responde</h3>
      {active(p, now) && <p className={css.explain}>Un tema apagado pide autorización al responsable.{explicit.map((t) => ` ${t.label}: apagado, no se responde.`)}</p>}
      {switches(topics)}
      <Facts rows={[companies !== null && ['Empresa', companies], ['Preguntas hoy', today], ['Vence', until], ['Último cambio', changed]]} />
      <div className={css.foot}>
        {see}
        <UnstyledButton className={css.primary} onClick={onEdit}>Cambiar límites</UnstyledButton>
      </div>
    </>
  );
}
