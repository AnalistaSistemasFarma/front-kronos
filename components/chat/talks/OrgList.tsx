'use client';

import type { ReactNode } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { NO_AREA, areaKey } from '../../../lib/agent-talks/org-layout';
import { areKin, bossOf, companyWords, DEFAULT_WORDS, directionOf, directionWords, lineKey, lineOf, liveDirection, ruleWords, talkWords, teamOf, type OrgAgent } from '../../../lib/agent-talks/org-view';
import { Badge, Chip, operatorWords, placeWords } from './OrgCanvas';
import type { OrgScreen } from './OrgPanels';
import css from './orgChart.module.css';

/** One or two agents: their cards at full size, with the line between them. */
export function OrgDuo({ screen }: { screen: OrgScreen }) {
  const { data, draft, picked, choose, nameOf } = screen;
  const pair = data.agents.length === 2 ? lineKey(draft, data.agents[0].code, data.agents[1].code).split('|') : null;
  const big = (code: string) => {
    const agent = screen.agentOf(code);
    return (
      <UnstyledButton className={css.big} aria-current={picked({ kind: 'agent', code }) || undefined} onClick={() => choose({ kind: 'agent', code })} data-testid={`org-card-${code}`}>
        <Badge agent={agent} size={60} />
        <span className={css.words}>
          <span className={css.name}>{agent.name}</span>
          <span className={css.sub}>{placeWords(agent)}</span>
          <span className={css.sub}>{operatorWords(agent.operator)}</span>
        </span>
      </UnstyledButton>
    );
  };
  let link: ReactNode = null;
  if (pair) {
    const [a, b] = pair;
    const line = lineOf(draft, a, b) ?? lineOf(draft, b, a);
    const kin = areKin(draft, a, b);
    const direction = liveDirection(data.agents, draft, a, b);
    link = (
      <UnstyledButton className={css.link} data-loose={!kin || undefined} aria-current={picked({ kind: 'line', a, b }) || undefined} onClick={() => choose({ kind: 'line', a, b })} data-testid='org-duo-line'>
        <span className={css.track}><Chip screen={screen} a={a} b={b} /></span>
        <span className={css.words}>
          <span className={css.name}>{directionWords(nameOf(a), nameOf(b), direction)}</span>
          <span className={css.sub}>{line ? (direction === 'none' ? 'Un bloqueo general detiene esta línea' : ruleWords(line, data.topics)) : directionOf(draft, a, b) !== 'none' ? (direction === 'none' ? 'Un bloqueo general detiene esta línea' : DEFAULT_WORDS) : kin ? 'La línea gris solo muestra el jefe' : data.canEdit && 'Elija aquí para abrir una línea'}</span>
        </span>
      </UnstyledButton>
    );
  }
  return (
    <div>
      <div className={css.duo}>
        {big(pair ? pair[0] : data.agents[0].code)}
        {link}
        {pair && big(pair[1])}
      </div>
      <p className={css.quiet}>Los demás agentes aparecerán aquí cuando su conexión esté instalada y probada.</p>
    </div>
  );
}

/** The chart on a phone: the same hierarchy, as a list. */
export default function OrgList({ screen, closed, onFold, found }: { screen: OrgScreen; closed: ReadonlySet<string>; onFold: (key: string) => void; found: OrgAgent[] | null }) {
  const { data, draft, nameOf } = screen;
  const codes = data.agents.map((a) => a.code);
  /** `boss`: this row also has the button of the line with its boss. */
  const row = (code: string, place: string, boss?: string | null) => (
    <div className={css.pairRow}>
      <UnstyledButton className={css.row} onClick={() => screen.choose({ kind: 'agent', code })} data-testid={`org-row-${code}`}>
        <Badge agent={screen.agentOf(code)} size={44} />
        <span className={css.words}>
          <span className={css.name}>{nameOf(code)}</span>
          <span className={css.sub}>{place}</span>
          <span className={`${css.sub} ${css.talks}`} data-testid={`org-talks-${code}`}>{talkWords(data.agents, draft, code)}</span>
        </span>
        {!boss && <IconChevronRight size={20} aria-hidden />}
      </UnstyledButton>
      {boss && (
        <UnstyledButton className={css.rowLine} aria-label={`Línea: ${directionWords(nameOf(boss), nameOf(code), liveDirection(data.agents, draft, boss, code))}`} onClick={() => screen.choose({ kind: 'line', a: boss, b: code })} data-testid={`org-row-line-${boss}-${code}`}>
          <Chip screen={screen} a={boss} b={code} />
        </UnstyledButton>
      )}
    </div>
  );
  const branch = (code: string): ReactNode => {
    const team = teamOf(draft, codes, code);
    return (
      <li key={code}>
        {row(code, companyWords(screen.agentOf(code)), bossOf(draft, code))}
        {team.length > 0 && <ul className={css.kids}>{team.map(branch)}</ul>}
      </li>
    );
  };

  if (found) {
    if (!found.length) return <div className={css.box}><h2>{'Ningún agente coincide'}</h2><p>Revise el nombre, el área o la empresa.</p></div>;
    return <ul className={css.list}>{found.map((a) => <li key={a.code}>{row(a.code, placeWords(a))}</li>)}</ul>;
  }
  const alone = codes.filter((c) => !bossOf(draft, c));
  const tops = alone.filter((c) => teamOf(draft, codes, c).length > 0);
  const loose = alone.filter((c) => !tops.includes(c));
  const areaOf = (code: string) => screen.agentOf(code).area || NO_AREA;
  const areas = [...new Set(loose.map(areaOf))].sort((a, b) => Number(a === NO_AREA) - Number(b === NO_AREA) || a.localeCompare(b, 'es'));
  return (
    <div className={css.list}>
      {tops.length > 0 && <ul>{tops.map(branch)}</ul>}
      {loose.length > 0 && (
        <section>
          <h2>Sin jefe asignado</h2>
          {areas.map((area) => {
            const members = loose.filter((c) => areaOf(c) === area);
            const shut = closed.has(areaKey(area));
            return (
              <div key={area}>
                <UnstyledButton className={css.toggle} aria-expanded={!shut} onClick={() => onFold(areaKey(area))}>
                  {area} <span>{members.length}</span>
                  <IconChevronDown className={css.turn} size={20} aria-hidden />
                </UnstyledButton>
                {!shut && <ul>{members.map(branch)}</ul>}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
