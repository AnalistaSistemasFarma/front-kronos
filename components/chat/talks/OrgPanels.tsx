'use client';

import type { ReactNode } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { companyLabel } from '../../../lib/agent-controls/wording';
import { dateField, lastDate } from '../../../lib/agent-talks/view';
import {
  bossOf, canAsk, dayOf, directionOf, directionWords, endOf, lineOf, problemOf, ruleWords, teamOf, withDirection, withRules,
  type Direction, type OrgAgent, type OrgData, type OrgDraft, type OrgLine,
} from '../../../lib/agent-talks/org-view';
import { Face, Facts } from './parts';
import css from './orgChart.module.css';
import base from './talks.module.css';

export type Pick = { kind: 'agent'; code: string } | { kind: 'line'; a: string; b: string };
/** What every part of the chart needs to draw itself. */
export interface OrgScreen {
  data: OrgData;
  draft: OrgDraft;
  now: Date;
  agentOf: (code: string) => OrgAgent;
  nameOf: (code: string) => string;
  picked: (pick: Pick) => boolean;
  choose: (pick: Pick) => void;
  edit: (change: (draft: OrgDraft) => OrgDraft) => void;
  changeBoss: (code: string, boss?: string | null) => void;
  addLine: (from: string) => void;
}

const QUARTER = 90 * 86_400_000;
const listed = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`);

function LineRow({ screen, line, other }: { screen: OrgScreen; line: OrgLine; other: string }) {
  return (
    <li>
      <UnstyledButton className={css.lineRow} onClick={() => screen.choose({ kind: 'line', a: line.from, b: line.to })} data-testid={`org-line-${line.from}-${line.to}`}>
        <Face agent={screen.agentOf(other)} code={other} name={screen.nameOf(other)} size={28} />
        <span className={base.main}>
          <span>{screen.nameOf(other)}</span>
          <span className={base.sub}>{ruleWords(line, screen.data.topics)}</span>
        </span>
        <IconChevronRight size={20} aria-hidden />
      </UnstyledButton>
    </li>
  );
}

export function AgentPanel({ screen, code, title }: { screen: OrgScreen; code: string; title?: ReactNode }) {
  const { data, draft, nameOf } = screen;
  const agent = screen.agentOf(code);
  const boss = bossOf(draft, code);
  const team = teamOf(draft, data.agents.map((a) => a.code), code);
  const asks = draft.lines.filter((l) => l.from === code);
  const gets = draft.lines.filter((l) => l.to === code);
  const none = agent.canReceive ? 'Ningún agente.' : `Ningún agente. ${agent.name} recibe reportes, no preguntas.`;
  return (
    <>
      <div className={css.who}>
        <Face agent={agent} code={code} name={agent.name} size={60} />
        <div className={base.main}>
          {title}
          <span className={base.sub}>{agent.connected ? 'Conectado' : 'Todavía no conectado'}</span>
        </div>
      </div>
      {agent.blocked && <p className={css.risk}>Tiene un bloqueo general y no puede preguntar. Sus líneas quedan guardadas.</p>}
      <Facts rows={[
        ['Área', agent.area ?? 'Sin registrar'],
        ['Operador', agent.operator ?? 'Sin registrar'],
        ['Jefe', <span key='boss'>{boss ? nameOf(boss) : 'Sin jefe'}{data.canEdit && <> <UnstyledButton className={base.textButton} onClick={() => screen.changeBoss(code)} data-testid='org-change-boss'>{'Cambiar jefe'}</UnstyledButton></>}</span>],
        team.length > 0 && ['A su cargo', team.map(nameOf).join(', ')],
      ]} />
      {asks.length + gets.length === 0 ? (
        <>
          <h3>Sin líneas todavía</h3>
          <p className={css.note}>{agent.name} no puede preguntar y nadie puede preguntarle.</p>
        </>
      ) : (
        <>
          <h3>Puede preguntarle a</h3>
          {asks.length ? <ul>{asks.map((l) => <LineRow key={l.to} screen={screen} line={l} other={l.to} />)}</ul> : <p className={css.note}>Ningún agente.</p>}
          <h3>Le pueden preguntar</h3>
          {gets.length ? <ul>{gets.map((l) => <LineRow key={l.from} screen={screen} line={l} other={l.from} />)}</ul> : <p className={css.note}>{none}</p>}
        </>
      )}
      {data.canEdit && data.agents.length > 2 && <UnstyledButton className={base.textButton} onClick={() => screen.addLine(code)}>Agregar línea</UnstyledButton>}
    </>
  );
}

export const lineTitle = (screen: OrgScreen, a: string, b: string) => directionWords(screen.nameOf(a), screen.nameOf(b), directionOf(screen.draft, a, b));

export function LinePanel({ screen, a, b }: { screen: OrgScreen; a: string; b: string }) {
  const { data, draft, now, nameOf, edit } = screen;
  const direction = directionOf(draft, a, b);
  const lines = [lineOf(draft, a, b), lineOf(draft, b, a)].filter((l): l is OrgLine => l !== undefined);
  const line = lines[0] as OrgLine | undefined;
  const [bossA, bossB] = [bossOf(draft, a), bossOf(draft, b)];
  const relation = bossB === a || bossA === b
    ? `${nameOf(bossB === a ? a : b)} es jefe de ${nameOf(bossB === a ? b : a)}. La línea se configura aparte.`
    : 'Línea directa, sin jerarquía.';
  const closed = [a, b].filter((code) => !screen.agentOf(code).canReceive);

  if (!data.canEdit) {
    return (
      <>
        <p className={css.note}>{relation}</p>
        {lines.length > 0 && <Facts rows={lines.map((l) => [lines.length === 1 ? 'Permiso' : canAsk(nameOf(l.from), nameOf(l.to)), ruleWords(l, data.topics)])} />}
      </>
    );
  }

  const option = (value: Direction, text: string, off = false) => (
    <label className={css.pick}>
      <input type='radio' name='org-direction' value={value} checked={direction === value} disabled={off} onChange={() => edit((d) => withDirection(d, a, b, value, data))} />
      <span>{text}</span>
    </label>
  );
  const rules = (change: (l: OrgLine) => Partial<OrgLine>) => edit((d) => withRules(d, a, b, change));
  const has = (l: OrgLine, id: string) => l.topics.some((g) => g.topic === id);
  const explicit = (id: string) => data.topics.some((t) => t.id === id && t.explicit);
  const flipTopic = (id: string) => {
    const on = line !== undefined && has(line, id);
    rules((l) => ({ topics: on ? l.topics.filter((g) => g.topic !== id) : has(l, id) ? l.topics : [...l.topics, { topic: id, companies: null }] }));
  };
  // A line that goes back to its own topics recovers the ones that it has saved.
  const chooseTopics = () => rules((l) => {
    const saved = lineOf(data, l.from, l.to);
    return l.allTopics ? { allTopics: false, topics: saved && !saved.allTopics ? saved.topics : l.topics } : {};
  });
  const problem = line ? problemOf(line, data.topics, now) : {};
  const apart = line?.allTopics ? data.topics.filter((t) => t.explicit && !has(line, t.id)).map((t) => t.label.toLowerCase()) : [];
  const different = lines.length === 2 && ruleWords(lines[0], data.topics) !== ruleWords(lines[1], data.topics);
  const day = line && line.endsAt !== null && !Number.isNaN(Date.parse(line.endsAt)) ? dayOf(line) : '';

  return (
    <>
      <p className={css.note}>{relation}</p>
      <fieldset className={css.plain}>
        <legend>Quién le pregunta a quién</legend>
        {option('ab', canAsk(nameOf(a), nameOf(b)), !screen.agentOf(b).canReceive)}
        {option('ba', canAsk(nameOf(b), nameOf(a)), !screen.agentOf(a).canReceive)}
        {option('both', 'Los dos pueden preguntarse', closed.length > 0)}
        {option('none', 'Sin línea. No se comunican')}
      </fieldset>
      {closed.length > 0 && <p className={css.note}>{listed(closed.map(nameOf))} no {closed.length > 1 ? 'reciben' : 'recibe'} preguntas. Los demás agentes le envían reportes.</p>}
      {line && (
        <>
          {different && <p className={css.risk}>Cada sentido tiene reglas distintas. Aquí se ven las de {nameOf(line.from)}. Un cambio se aplica a los dos.</p>}
          <h3 id='org-topics'>Temas</h3>
          <div className={css.choices} role='group' aria-labelledby='org-topics'>
            <UnstyledButton aria-pressed={line.allTopics} onClick={() => rules((l) => ({ allTopics: true, topics: l.topics.filter((g) => explicit(g.topic)) }))}>Todos</UnstyledButton>
            <UnstyledButton aria-pressed={!line.allTopics} onClick={chooseTopics}>Elegir temas</UnstyledButton>
          </div>
          {apart.length > 0 && <p className={css.note}>No incluye {listed(apart)}. Ese permiso se da aparte, en la pestaña Permisos.</p>}
          {!line.allTopics && (
            <>
              {problem.topics && <p className={css.bad} role='alert'>{problem.topics}</p>}
              {data.topics.map((t) => {
                const companies = line.topics.find((g) => g.topic === t.id)?.companies;
                return (
                  <label key={t.id} className={css.pick}>
                    <input type='checkbox' checked={has(line, t.id)} onChange={() => flipTopic(t.id)} />
                    <span>{t.label}{companies && <small>Solo {listed(companies.map(companyLabel))}</small>}</span>
                  </label>
                );
              })}
            </>
          )}
          <h3 id='org-end'>Vencimiento</h3>
          <div className={css.choices} role='group' aria-labelledby='org-end'>
            <UnstyledButton aria-pressed={line.endsAt === null} onClick={() => rules(() => ({ endsAt: null }))}>Sin vencimiento</UnstyledButton>
            <UnstyledButton aria-pressed={line.endsAt !== null} onClick={() => line.endsAt === null && rules(() => ({ endsAt: endOf(dateField(new Date(now.getTime() + QUARTER))) }))}>Con fecha</UnstyledButton>
          </div>
          {line.endsAt !== null && (
            <label className={base.field}>
              <span>Último día</span>
              <input
                type='date' value={day} min={dateField(now)} max={lastDate(now)} aria-invalid={problem.end ? true : undefined} aria-describedby={problem.end ? 'org-end-error' : undefined}
                onChange={(e) => { const next = e.currentTarget.value; rules(() => ({ endsAt: Number.isNaN(Date.parse(`${next}T23:59:59-05:00`)) ? '' : endOf(next) })); }}
              />
            </label>
          )}
          {problem.end && <p className={css.bad} role='alert' id='org-end-error'>{problem.end}</p>}
        </>
      )}
    </>
  );
}
