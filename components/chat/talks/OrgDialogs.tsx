'use client';

import type { ReactNode } from 'react';
import { UnstyledButton } from '@mantine/core';
import { NO_AREA } from '../../../lib/agent-talks/org-layout';
import { bossOf, canAsk, DEFAULT_WORDS, isDefault, isOpen, isUnder, lineOf, problemOf, ruleWords, withLine, type OrgAgent, type OrgHistory } from '../../../lib/agent-talks/org-view';
import { BlockNote, type OrgScreen } from './OrgPanels';
import { Face } from './parts';
import css from './orgChart.module.css';
import base from './talks.module.css';

export interface BossMove { kind: 'boss'; code: string; to: string | null; add: boolean; drop: boolean }
export interface NewLine { kind: 'add'; from: string; to: string }

export function Foot({ cancel, onCancel, children }: { cancel: string; onCancel: () => void; children: ReactNode }) {
  return (
    <div className={base.foot}>
      <UnstyledButton onClick={onCancel}>{cancel}</UnstyledButton>
      {children}
    </div>
  );
}

function AgentSelect({ label, value, empty, agents, off, onPick, testId }: { label: string; value: string; empty: string; agents: OrgAgent[]; off: (a: OrgAgent) => boolean; onPick: (code: string) => void; testId: string }) {
  const chosen = agents.find((a) => a.code === value);
  const areas = [...new Set(agents.map((a) => a.area || NO_AREA))].sort((a, b) => Number(a === NO_AREA) - Number(b === NO_AREA) || a.localeCompare(b, 'es'));
  return (
    <label className={base.field}>
      <span>{label}</span>
      <span className={css.chooser}>
        {chosen && <Face agent={chosen} code={chosen.code} name={chosen.name} size={40} />}
        <select value={value} onChange={(e) => onPick(e.currentTarget.value)} data-testid={testId}>
          <option value=''>{empty}</option>
          {areas.map((area) => (
            <optgroup key={area} label={area}>
              {agents.filter((a) => (a.area || NO_AREA) === area).sort((a, b) => a.name.localeCompare(b.name, 'es')).map((a) => <option key={a.code} value={a.code} disabled={off(a)}>{a.name}</option>)}
            </optgroup>
          ))}
        </select>
      </span>
    </label>
  );
}

/** The rules that this line would really have. With a line in the other direction they are not the usual ones. */
function newRules({ data, draft }: OrgScreen, from: string, to: string): string {
  const line = lineOf(withLine(draft, from, to, data.topics, data), from, to);
  if (!line) return `${DEFAULT_WORDS}: todos los temas y todas las empresas.`;
  return `${ruleWords(line, data.topics)}. ${problemOf(line, data.topics, new Date()).topics ? 'Elija los temas antes de guardar.' : 'Puede ajustarla después.'}`;
}

/** Another boss moves the card and the team. The lines change only when the person leaves the boxes marked. */
export function BossForm({ screen, move, onMove, onCancel, onDone }: { screen: OrgScreen; move: BossMove; onMove: (move: BossMove) => void; onCancel: () => void; onDone: () => void }) {
  const { data, draft, nameOf } = screen;
  const { code, to } = move;
  const name = nameOf(code);
  const old = bossOf(draft, code);
  const team = data.agents.filter((a) => a.code !== code && isUnder(draft, a.code, code));
  return (
    <>
      <AgentSelect label='Nuevo jefe' value={to ?? ''} empty='Sin jefe' agents={data.agents.filter((a) => a.code !== code)} off={(a) => isUnder(draft, a.code, code)} onPick={(next) => onMove({ ...move, to: next || null })} testId='org-boss' />
      {team.length > 0 && <p className={css.note}>Los agentes a cargo de {name} no pueden ser su jefe.</p>}
      {to !== old && (
        <>
          <h3>Qué cambia</h3>
          {to && (isOpen(draft, to, code) ? <p className={css.note}>{isDefault(draft, to, code) ? 'Ya está abierto por defecto' : 'Esta línea ya existe'} y no cambia: {canAsk(nameOf(to), name)}.</p>
            : !screen.agentOf(code).canReceive ? <p className={css.note}>{name} no recibe preguntas. No se agrega ninguna línea.</p> : (
              <label className={css.pick}>
                <input type='checkbox' checked={move.add} onChange={(e) => onMove({ ...move, add: e.currentTarget.checked })} />
                <span>Agregar la línea: {canAsk(nameOf(to), name)}<small>{newRules(screen, to, code)}</small></span>
              </label>
            ))}
          {to && move.add && screen.agentOf(code).canReceive && !isOpen(draft, to, code) && <BlockNote screen={screen} from={to} to={code} />}
          {old && lineOf(draft, old, code) && (
            <label className={css.pick}>
              <input type='checkbox' checked={move.drop} onChange={(e) => onMove({ ...move, drop: e.currentTarget.checked })} />
              <span>Quitar la línea: {canAsk(nameOf(old), name)}</span>
            </label>
          )}
          <p className={css.note}>{team.length > 0 && `Su equipo se mueve con ${name}: ${team.map((a) => a.name).join(', ')}. `}Las demás líneas no cambian.</p>
        </>
      )}
      <Foot cancel='Cancelar' onCancel={onCancel}>
        <UnstyledButton className={base.primary} disabled={to === old} onClick={onDone} data-testid='org-boss-done'>Cambiar jefe</UnstyledButton>
      </Foot>
    </>
  );
}

export function LineForm({ screen, line, onLine, onCancel, onDone }: { screen: OrgScreen; line: NewLine; onLine: (line: NewLine) => void; onCancel: () => void; onDone: () => void }) {
  const { data, draft } = screen;
  const { from, to } = line;
  const there = from !== '' && to !== '' && lineOf(draft, from, to) !== undefined;
  const free = from !== '' && to !== '' && isDefault(draft, from, to);
  const closed = data.agents.filter((a) => !a.canReceive).map((a) => a.name);
  return (
    <>
      <AgentSelect label='Quién pregunta' value={from} empty='Elija un agente' agents={data.agents} off={(a) => a.code === to} onPick={(code) => onLine({ ...line, from: code })} testId='org-from' />
      <AgentSelect label='Quién responde' value={to} empty='Elija un agente' agents={data.agents} off={(a) => a.code === from || !a.canReceive} onPick={(code) => onLine({ ...line, to: code })} testId='org-to' />
      {closed.length > 0 && <p className={css.note}>{closed.join(', ')} no {closed.length > 1 ? 'se pueden' : 'se puede'} elegir para responder. Solo {closed.length > 1 ? 'reciben' : 'recibe'} reportes.</p>}
      {there && <p className={css.bad} role='alert'>Esta línea ya existe.</p>}
      {from && to && !there && <p className={css.note}>{newRules(screen, from, to)}</p>}
      {from && to && !there && <BlockNote screen={screen} from={from} to={to} />}
      <Foot cancel='Cancelar' onCancel={onCancel}>
        <UnstyledButton className={base.primary} disabled={!from || !to || there} onClick={onDone} data-testid='org-add-done'>{free ? 'Ver o limitar' : 'Agregar'}</UnstyledButton>
      </Foot>
    </>
  );
}

const WHEN = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** One save writes several records; they read as one entry. */
export function HistoryList({ history }: { history: OrgHistory[] }) {
  if (!history.length) return <p className={css.note}>Todavía no hay cambios guardados.</p>;
  const groups: Array<{ key: string; by: string; when: string; words: string[] }> = [];
  for (const h of history) {
    const when = WHEN.format(new Date(h.at));
    const key = `${h.by}|${when}`;
    const last = groups[groups.length - 1];
    if (last?.key === key) last.words.push(h.text);
    else groups.push({ key, by: h.by, when, words: [h.text] });
  }
  return (
    <ul className={css.log}>
      {groups.map((g, i) => (
        <li key={`${g.key}|${i}`}>
          <span className={base.sub}>{g.when} · {g.by}</span>
          {g.words.map((w, n) => <p key={n}>{w}</p>)}
        </li>
      ))}
    </ul>
  );
}
