'use client';

import type { ReactNode } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { NO_AREA, areaKey } from '../../../lib/agent-talks/org-layout';
import { areKin, bossOf, directionOf, directionWords, lineKey, lineOf, linesOf, ruleWords, teamOf, type OrgAgent } from '../../../lib/agent-talks/org-view';
import { Chip, lonely, operatorWords } from './OrgCanvas';
import type { OrgScreen } from './OrgPanels';
import { Face } from './parts';
import css from './orgChart.module.css';

/** One or two agents: their cards at full size, with the line between them. */
export function OrgDuo({ screen }: { screen: OrgScreen }) {
  const { data, draft, picked, choose, nameOf } = screen;
  const pair = data.agents.length === 2 ? lineKey(draft, data.agents[0].code, data.agents[1].code).split('|') : null;
  const big = (code: string) => {
    const agent = screen.agentOf(code);
    return (
      <UnstyledButton className={css.big} aria-current={picked({ kind: 'agent', code }) || undefined} onClick={() => choose({ kind: 'agent', code })} data-testid={`org-card-${code}`}>
        <Face agent={agent} code={code} name={agent.name} size={60} />
        <span className={css.words}>
          <span className={css.name}>{agent.name}</span>
          <span className={css.sub}>{agent.area ?? NO_AREA}</span>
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
    link = (
      <UnstyledButton className={css.link} data-loose={!kin || undefined} aria-current={picked({ kind: 'line', a, b }) || undefined} onClick={() => choose({ kind: 'line', a, b })} data-testid='org-duo-line'>
        <span className={css.track}><Chip screen={screen} a={a} b={b} /></span>
        <span className={css.words}>
          <span className={css.name}>{directionWords(nameOf(a), nameOf(b), directionOf(draft, a, b))}</span>
          <span className={css.sub}>{line ? ruleWords(line, data.topics) : kin ? 'La línea gris solo muestra el jefe' : data.canEdit && 'Elija aquí para abrir una línea'}</span>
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
  const row = (code: string, sub: string) => (
    <UnstyledButton className={css.row} onClick={() => screen.choose({ kind: 'agent', code })} data-testid={`org-row-${code}`}>
      <Face agent={screen.agentOf(code)} code={code} name={nameOf(code)} />
      <span className={css.words}>
        <span className={css.name}>{nameOf(code)}</span>
        <span className={css.sub}>{sub}</span>
      </span>
      <IconChevronRight size={20} aria-hidden />
    </UnstyledButton>
  );
  const subOf = (code: string) => {
    if (lonely(screen, code)) return 'Sin líneas todavía';
    const boss = bossOf(draft, code);
    const direction = boss ? directionOf(draft, boss, code) : 'none';
    if (boss) return direction === 'none' ? `Sin línea con ${nameOf(boss)}` : directionWords(nameOf(boss), nameOf(code), direction);
    const count = linesOf(draft, code).length;
    return count === 1 ? '1 línea' : `${count} líneas`;
  };
  const branch = (code: string): ReactNode => {
    const team = teamOf(draft, codes, code);
    return (
      <li key={code}>
        {row(code, subOf(code))}
        {team.length > 0 && <ul className={css.kids}>{team.map(branch)}</ul>}
      </li>
    );
  };

  if (found) {
    if (!found.length) return <div className={css.box}><h2>{'Ningún agente coincide'}</h2><p>Revise el nombre o el área.</p></div>;
    return <ul className={css.list}>{found.map((a) => <li key={a.code}>{row(a.code, a.area ?? NO_AREA)}</li>)}</ul>;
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
