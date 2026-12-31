'use client';

import type { ReactNode } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { companyLabel } from '../../../lib/agent-controls/wording';
import { dateField, lastDate } from '../../../lib/agent-talks/view';
import {
  bossOf, canAsk, dayOf, DEFAULT_WORDS, defaultLine, defaultsFrom, defaultsTo, directionOf, endOf, endWords, isBlocked, isDefault, isOpen, isPairChanged, lineOf, problemOf, ruleWords, shortCompany, summaryOf, teamOf, topicWords, withAllTopics, withDefault, withDirection, withLine, withRules, withTopic,
  type Direction, type OrgAgent, type OrgData, type OrgDraft, type OrgLine,
} from '../../../lib/agent-talks/org-view';
import { CompanyMark, Face, Facts } from './parts';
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
  /** `done`: a message with the way to undo it. */
  edit: (change: (draft: OrgDraft) => OrgDraft, done?: string) => void;
  changeBoss: (code: string, boss?: string | null) => void;
  addLine: (from: string) => void;
}

const QUARTER = 90 * 86_400_000;
const listed = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`);

/** A closed line looks like no line, so the screen says it before the person opens it again. */
export function BlockNote({ screen, from, to }: { screen: OrgScreen; from: string; to: string }) {
  if (!isBlocked(screen.data, from, to)) return null;
  return <p className={css.risk} role='status' data-testid='org-blocked'>{`Hoy está bloqueado: ${canAsk(screen.nameOf(from), screen.nameOf(to))}. ${screen.data.defaults ? 'Este cambio' : 'La línea'} quita ese bloqueo. Debe confirmarlo antes de guardar.`}</p>;
}

function LineRow({ screen, line, other }: { screen: OrgScreen; line: OrgLine; other: string }) {
  return (
    <li>
      <UnstyledButton className={css.lineRow} onClick={() => screen.choose({ kind: 'line', a: line.from, b: line.to })} data-testid={`org-line-${line.from}-${line.to}`}>
        <Face agent={screen.agentOf(other)} code={other} name={screen.nameOf(other)} size={36} />
        <span className={base.main}>
          <span>{screen.nameOf(other)}</span>
          <span className={base.sub}>{topicWords(line, screen.data.topics)}</span>
        </span>
        <IconChevronRight size={20} aria-hidden />
      </UnstyledButton>
    </li>
  );
}

/** The directions that are open by default go in one closed list, so the lines with a rule of their own stay in view. */
function Defaults({ screen, codes, pick }: { screen: OrgScreen; codes: string[]; pick: (code: string) => Pick }) {
  if (!codes.length) return null;
  return (
    <details className={css.defaults}>
      <summary>{`${DEFAULT_WORDS}: ${codes.length === 1 ? '1 agente' : `${codes.length} agentes`}`}<IconChevronDown size={20} aria-hidden /></summary>
      <ul>
        {codes.map((code) => (
          <li key={code}>
            <UnstyledButton className={css.lineRow} onClick={() => screen.choose(pick(code))} data-testid={`org-default-${code}`}>
              <Face agent={screen.agentOf(code)} code={code} name={screen.nameOf(code)} size={36} />
              <span className={base.main}><span>{screen.nameOf(code)}</span><span className={base.sub}>Todos los temas</span></span>
              <IconChevronRight size={20} aria-hidden />
            </UnstyledButton>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** The closed directions, each one with a way to its detail and a way to open it again. */
function Shut({ screen, codes, pair }: { screen: OrgScreen; codes: string[]; pair: (code: string) => { from: string; to: string } }) {
  const { data, draft, nameOf, agentOf } = screen;
  if (!codes.length) return null;
  const why = ({ from, to }: { from: string; to: string }) =>
    agentOf(from).blocked ? 'Bloqueo general' : isBlocked(data, from, to) ? 'Bloqueado' : isOpen(data, from, to) ? 'Cambio sin guardar' : 'Su permiso venció';
  const reopen = ({ from, to }: { from: string; to: string }) => {
    const next = withLine(draft, from, to, data.topics, data);
    screen.edit(() => next, `${isDefault(next, from, to) ? `Vuelve a ${DEFAULT_WORDS}` : 'Se abre de nuevo'}: ${canAsk(nameOf(from), nameOf(to))}`);
  };
  return (
    <details className={css.defaults} open={codes.length <= 5 || undefined}>
      <summary>{`Cerrado: ${codes.length === 1 ? '1 agente' : `${codes.length} agentes`}`}<IconChevronDown size={20} aria-hidden /></summary>
      <ul>
        {codes.map((code) => {
          const { from, to } = pair(code);
          return (
            <li key={code} className={css.shut}>
              <UnstyledButton className={css.lineRow} onClick={() => screen.choose({ kind: 'line', a: from, b: to })} data-testid={`org-shut-${from}-${to}`}>
                <Face agent={agentOf(code)} code={code} name={nameOf(code)} size={36} />
                <span className={base.main}><span>{nameOf(code)}</span><span className={base.sub}>{why({ from, to })}</span></span>
              </UnstyledButton>
              {data.canEdit && !agentOf(from).blocked && <UnstyledButton className={base.textButton} aria-label={`Volver a abrir: ${canAsk(nameOf(from), nameOf(to))}`} onClick={() => reopen({ from, to })}>Volver a abrir</UnstyledButton>}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

export function AgentPanel({ screen, code, title }: { screen: OrgScreen; code: string; title?: ReactNode }) {
  const { data, draft, nameOf } = screen;
  const agent = screen.agentOf(code);
  const boss = bossOf(draft, code);
  const team = teamOf(draft, data.agents.map((a) => a.code), code);
  const asks = draft.lines.filter((l) => l.from === code);
  // When the rest is open, a general block closes everything that leaves from the agent, here and in the panels of the others.
  const stopped = (from: string) => draft.defaults !== undefined && screen.agentOf(from).blocked;
  const gets = draft.lines.filter((l) => l.to === code && !stopped(l.from));
  const [freeOut, freeIn] = [stopped(code) ? [] : defaultsFrom(draft, code), defaultsTo(draft, code).filter((c) => !stopped(c))];
  const others = data.agents.map((a) => a.code).filter((c) => c !== code);
  // Closed directions are the exception when the rest is open, so the panel names them.
  const shutOut = draft.defaults && !agent.blocked ? others.filter((c) => screen.agentOf(c).canReceive && !isOpen(draft, code, c)) : [];
  const shutIn = draft.defaults && agent.canReceive ? others.filter((c) => stopped(c) || !isOpen(draft, c, code)) : [];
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
      {!draft.defaults && asks.length + gets.length === 0 ? (
        <>
          <h3>Sin líneas todavía</h3>
          <p className={css.note}>{agent.name} no puede preguntar y nadie puede preguntarle.</p>
        </>
      ) : (
        <>
          <h3>Le puede preguntar a</h3>
          {stopped(code) && <p className={css.note}>Ningún agente, por su bloqueo general.</p>}
          {asks.length ? <ul>{asks.map((l) => <LineRow key={l.to} screen={screen} line={l} other={l.to} />)}</ul> : freeOut.length === 0 && !stopped(code) && <p className={css.note}>Ningún agente.</p>}
          <Defaults screen={screen} codes={freeOut} pick={(to) => ({ kind: 'line', a: code, b: to })} />
          <Shut screen={screen} codes={shutOut} pair={(to) => ({ from: code, to })} />
          <h3>Le pueden preguntar</h3>
          {gets.length ? <ul>{gets.map((l) => <LineRow key={l.from} screen={screen} line={l} other={l.from} />)}</ul> : freeIn.length === 0 && <p className={css.note}>{none}</p>}
          <Defaults screen={screen} codes={freeIn} pick={(from) => ({ kind: 'line', a: from, b: code })} />
          <Shut screen={screen} codes={shutIn} pair={(from) => ({ from, to: code })} />
        </>
      )}
      {data.canEdit && data.agents.length > 2 && <UnstyledButton className={base.textButton} onClick={() => screen.addLine(code)}>Agregar línea</UnstyledButton>}
      <Facts rows={[
        [agent.companies.length > 1 ? 'Empresas' : 'Empresa', agent.companies.length === 0 ? 'Sin empresa registrada' : (
          <span key='companies' className={css.companies}>
            {agent.allCompanies && <b>Todas las empresas</b>}
            {agent.companies.map((c) => <span key={c}><CompanyMark name={c} />{shortCompany(c)}</span>)}
          </span>
        )],
        ['Área', agent.area ?? 'Sin registrar'],
        ['Operador', agent.operator ?? 'Sin registrar'],
        ['Jefe', <span key='boss'>{boss ? nameOf(boss) : 'Sin jefe'}{data.canEdit && <> <UnstyledButton className={base.textButton} onClick={() => screen.changeBoss(code)} data-testid='org-change-boss'>{'Cambiar jefe'}</UnstyledButton></>}</span>],
        team.length > 0 && ['A su cargo', team.map(nameOf).join(', ')],
      ]} />
    </>
  );
}

export const lineTitle = (screen: OrgScreen, a: string, b: string) => `${screen.nameOf(a)} y ${screen.nameOf(b)}`;

/** What these two agents can talk about today. It reads the saved data, and an administrator that cannot edit sees the same. */
function Summary({ screen, a, b }: { screen: OrgScreen; a: string; b: string }) {
  const { data, nameOf } = screen;
  const { open, closed } = summaryOf(data, a, b, nameOf, data.topics);
  const both = open.length === 1 && open[0].pairs.length === 2;
  return (
    <section className={css.summary} aria-label='Qué pueden conversar' data-testid='org-summary'>
      {isPairChanged(data, screen.draft, a, b) && <p className={css.risk} role='status'>Hay cambios sin guardar. Esto es lo que está vigente hoy.</p>}
      {open.length === 0 && <h3>No se comunican</h3>}
      {open.map((block) => (
        <div key={block.pairs[0].from} data-testid={`org-summary-${block.pairs[0].from}-${block.pairs[0].to}`}>
          {block.pairs.map((p) => <h3 key={p.from}>{canAsk(nameOf(p.from), nameOf(p.to))}</h3>)}
          <ul>
            {block.all && <li><b>Todos los temas</b> <span>Todas las empresas</span></li>}
            {block.topics.map((t) => <li key={t.label}><b>{t.label}</b>{t.where && <> <span>{t.where}</span></>}</li>)}
          </ul>
          {block.included.length > 0 && <p>Incluye {listed(block.included.map((t) => t.charAt(0).toLowerCase() + t.slice(1)))}.</p>}
          {block.apart.length > 0 && <p>{listed(block.apart)}: se da aparte y hoy no está permitido.</p>}
          <p>{`${block.end.charAt(0).toUpperCase()}${block.end.slice(1)}. Máximo ${block.perDay === 1 ? '1 pregunta' : `${block.perDay.toLocaleString('es-CO')} preguntas`} al día${both ? ' en cada sentido' : ''}.`}</p>
        </div>
      ))}
      {closed.map(({ from, to, why }) => (open.length > 0 || why) && <p key={from}>{`${nameOf(from)} no le puede preguntar a ${nameOf(to)}.${why ? ` ${why}` : ''}`}</p>)}
      <h3>Nunca se comparte</h3>
      <p>Regla para todos los agentes: salarios, nómina, salud, cuentas bancarias personales, sanciones, cédulas y direcciones de residencia. Ninguna línea la cambia.</p>
    </section>
  );
}

export function LinePanel({ screen, a, b }: { screen: OrgScreen; a: string; b: string }) {
  const { data, draft, now, nameOf, edit } = screen;
  const direction = directionOf(draft, a, b);
  const free = (l: OrgLine) => isDefault(draft, l.from, l.to);
  const lines = [[a, b], [b, a]].flatMap(([from, to]) => lineOf(draft, from, to) ?? (isDefault(draft, from, to) ? [defaultLine(from, to, data.topics)] : []));
  const changed = isPairChanged(data, draft, a, b);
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
        <Summary screen={screen} a={a} b={b} />
      </>
    );
  }

  const option = (value: Direction, text: string, off = false) => (
    <label className={css.pick}>
      <input type='radio' name='org-direction' value={value} checked={direction === value} disabled={off} onChange={() => edit((d) => withDirection(d, a, b, value, data.topics, data))} />
      <span>{text}</span>
    </label>
  );
  const rules = (change: (l: OrgLine) => Partial<OrgLine>) => edit((d) => withRules(d, a, b, change, data));
  const has = (l: OrgLine, id: string) => l.topics.some((g) => g.topic === id);
  // A line that goes back to its own topics recovers the ones that it has saved.
  const chooseTopics = () => rules((l) => {
    const saved = lineOf(data, l.from, l.to);
    return l.allTopics ? { allTopics: false, topics: saved && !saved.allTopics ? saved.topics : free(l) ? [] : l.topics } : {};
  });
  const problem = line && !free(line) ? problemOf(line, data.topics, now) : {};
  // The boxes show the first direction, so a problem of the other one needs its own words.
  const other = lines[1] && !free(lines[1]) ? problemOf(lines[1], data.topics, now) : {};
  const inside = line?.allTopics ? data.topics.filter((t) => t.explicit && has(line, t.id)).map((t) => t.label.toLowerCase()) : [];
  const apart = line?.allTopics && !(data.defaults && line.endsAt === null) ? data.topics.filter((t) => t.explicit && !has(line, t.id)).map((t) => t.label.toLowerCase()) : [];
  const different = lines.length === 2 && ruleWords(lines[0], data.topics) !== ruleWords(lines[1], data.topics);
  // Each direction with a limit or a block of its own has one step back to the default.
  const own = data.defaults ? [[a, b], [b, a]].filter(([from, to]) => !isDefault(draft, from, to) && screen.agentOf(to).canReceive) : [];
  const day = line && line.endsAt !== null && !Number.isNaN(Date.parse(line.endsAt)) ? dayOf(line) : '';

  return (
    <>
      <p className={css.note}>{relation}</p>
      <Summary screen={screen} a={a} b={b} />
      <fieldset className={css.plain}>
        <legend>Quién le pregunta a quién</legend>
        {closed.length > 0 && <p className={css.note}>{listed(closed.map(nameOf))} no {closed.length > 1 ? 'reciben' : 'recibe'} preguntas. Los demás agentes le envían reportes.</p>}
        {option('ab', canAsk(nameOf(a), nameOf(b)), !screen.agentOf(b).canReceive)}
        {option('ba', canAsk(nameOf(b), nameOf(a)), !screen.agentOf(a).canReceive)}
        {option('both', 'Los dos pueden preguntarse', closed.length > 0)}
        {option('none', data.defaults ? 'No se comunican' : 'Sin línea. No se comunican')}
      </fieldset>
      {own.map(([from, to]) => (
        <UnstyledButton key={from} className={base.textButton} onClick={() => edit((d) => withDefault(d, from, to), `Vuelve a ${DEFAULT_WORDS}: ${canAsk(nameOf(from), nameOf(to))}`)} data-testid={`org-reset-${from}-${to}`}>
          {`Volver a ${DEFAULT_WORDS}: ${canAsk(nameOf(from), nameOf(to))}`}
        </UnstyledButton>
      ))}
      {lines.map((l) => <BlockNote key={l.from} screen={screen} from={l.from} to={l.to} />)}
      {line && (
        <>
          {lines.some(free) && <p className={css.note} data-testid='org-default-note'>{DEFAULT_WORDS}: todos los temas y todas las empresas. Si cambia los temas o la fecha, la línea queda con su propia regla.</p>}
          {different && <p className={css.risk}>Cada sentido tiene reglas distintas. Aquí se ven las de {nameOf(line.from)}. Un cambio se aplica a los dos.</p>}
          <h3 id='org-topics'>Temas</h3>
          <div className={css.choices} role='group' aria-labelledby='org-topics'>
            <UnstyledButton aria-pressed={line.allTopics} onClick={() => edit((d) => withAllTopics(d, a, b, data))}>Todos</UnstyledButton>
            <UnstyledButton aria-pressed={!line.allTopics} onClick={chooseTopics}>Elegir temas</UnstyledButton>
          </div>
          {line && inside.length > 0 && <p className={css.note}>También incluye {listed(inside)}, {endWords(line)}. Para quitarlo, use Elegir temas.</p>}
          {changed && apart.length > 0 && <p className={css.note}>No incluye {listed(apart)}. Ese permiso se da aparte, en la pestaña Permisos.</p>}
          {!problem.topics && other.topics && <p className={css.bad} role='alert'>{`Falta un tema para esta línea: ${canAsk(nameOf(lines[1].from), nameOf(lines[1].to))}.`}</p>}
          {!line.allTopics && (
            <>
              {problem.topics && <p className={css.bad} role='alert'>{problem.topics}</p>}
              {data.topics.map((t) => {
                const companies = line.topics.find((g) => g.topic === t.id)?.companies;
                return (
                  <label key={t.id} className={css.pick}>
                    <input type='checkbox' checked={has(line, t.id)} onChange={() => edit((d) => withTopic(d, a, b, t.id, data))} />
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
          {!problem.end && other.end && <p className={css.bad} role='alert'>{`${canAsk(nameOf(lines[1].from), nameOf(lines[1].to))}: ${other.end}`}</p>}
          {problem.end && <p className={css.bad} role='alert' id='org-end-error'>{problem.end}</p>}
        </>
      )}
    </>
  );
}
