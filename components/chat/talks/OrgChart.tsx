'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Menu, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconArrowLeft, IconHistory } from '@tabler/icons-react';
import toast from 'react-hot-toast';
import PhoneScreenHeader from '../../ui/phone/PhoneScreenHeader';
import { NO_AREA, areaKey, holdersOf } from '../../../lib/agent-talks/org-layout';
import { bossOf, canAsk, changesOf, DEFAULT_WORDS, isBroken, isDefault, isOpen, isUnder, lineKey, lineOf, partnersOf, searchText, withBoss, withLine, type OrgAgent, type OrgData, type OrgDraft } from '../../../lib/agent-talks/org-view';
import OrgCanvas, { placeWords, type CanvasHandle } from './OrgCanvas';
import { BossForm, Foot, HistoryList, LineForm, type BossMove, type NewLine } from './OrgDialogs';
import OrgList, { OrgDuo } from './OrgList';
import { AgentPanel, LinePanel, lineTitle, type OrgScreen, type Pick } from './OrgPanels';
import { Dialog, Face } from './parts';
import css from './orgChart.module.css';
import base from './talks.module.css';

type Question = BossMove | NewLine | { kind: 'review' | 'discard' | 'history' };
type Refusal = { text: string; stale: boolean };
type Failure = { title: string; text: string; again: boolean };

const STALE = 'Otra persona cambió el organigrama. Recargue la página para ver los cambios.';
const NO_AGENT: OrgAgent = { code: '', name: '', avatarUrl: null, avatarVersion: null, area: null, operator: null, connected: false, canReceive: false, blocked: false, companies: [], allCompanies: false };
const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const counted = (n: number) => (n === 1 ? '1 cambio' : `${n} cambios`);

async function read(): Promise<OrgData | Failure> {
  const res = await fetch('/api/chat/talks?org=1', { cache: 'no-store' }).catch(() => null);
  const body = (await res?.json().catch(() => null)) as (OrgData & { error?: string }) | null;
  if (res?.ok && body) return body;
  if (res?.status === 404) return { title: 'Las conversaciones entre agentes están apagadas', text: 'Un administrador las puede encender.', again: false };
  if (res?.status === 401 || res?.status === 403) return { title: 'No puede ver el organigrama', text: body?.error || 'Solo un administrador puede verlo.', again: false };
  return { title: 'No se pudo cargar el organigrama', text: (res?.status === 503 && body?.error) || 'Los permisos guardados siguen activos.', again: true };
}

/** With many agents the areas start closed, so the first look fits on the screen. */
const startClosed = (agents: OrgAgent[]) => new Set(agents.length > 16 ? agents.map((a) => areaKey(a.area || NO_AREA)) : []);

/** The hierarchy and the lines of permission. Every change waits in a draft until the person saves all of them together. */
export default function OrgChart({ visible, tabs, onSaved }: { visible: boolean; tabs: ReactNode; onSaved: () => void }) {
  const wide = useMediaQuery('(min-width: 992px)', false, { getInitialValueInEffect: true });
  const [data, setData] = useState<OrgData | null>(null);
  const [draft, setDraft] = useState<OrgDraft>({ bosses: {}, lines: [] });
  const [failure, setFailure] = useState<Failure | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [closed, setClosed] = useState<ReadonlySet<string> | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  /** What the selection opened. It closes again when the selection ends. */
  const [peek, setPeek] = useState<ReadonlySet<string>>(new Set());
  const [back, setBack] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [question, setQuestion] = useState<Question | null>(null);
  const [saving, setSaving] = useState(false);
  const [unblock, setUnblock] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const canvas = useRef<CanvasHandle>(null);
  const detail = useRef<HTMLDivElement>(null);
  const hits = useRef<HTMLDivElement>(null);
  const undoToast = useRef<string | null>(null);
  const busy = useRef(false);

  const agents = useMemo(() => new Map((data?.agents ?? []).map((a) => [a.code, a])), [data]);
  const agentOf = useCallback((code: string) => agents.get(code) ?? { ...NO_AGENT, code, name: code }, [agents]);
  const nameOf = useCallback((code: string) => agentOf(code).name, [agentOf]);
  const changes = useMemo(() => (data ? changesOf(data, draft, nameOf, data.topics) : null), [data, draft, nameOf]);
  const count = changes?.words.length ?? 0;
  const dirty = useRef(false);
  dirty.current = count > 0;

  /** `drop`: the page has nothing true to show without the new data. The person never sees saved changes as pending ones. */
  const load = useCallback(async (drop?: 'saved' | 'stale') => {
    const answer = await read();
    if ('title' in answer) {
      setFailure(drop === 'saved' ? { title: 'Los cambios quedaron guardados', text: 'No se pudo recargar el organigrama.', again: true } : answer);
      if (drop) setData(null);
      return;
    }
    setFailure(null);
    setNow(new Date());
    setData(answer);
    setDraft({ bosses: answer.bosses, lines: answer.lines, defaults: answer.defaults });
    setClosed((old) => old ?? startClosed(answer.agents));
  }, []);
  // The other tabs also change permissions. A draft with changes stays, and the server checks it when the person saves.
  useEffect(() => { if (visible && !dirty.current) void load(); }, [visible, load]);
  useEffect(() => {
    if (!count) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', stay);
    return () => window.removeEventListener('beforeunload', stay);
  }, [count]);

  const forgetUndo = () => { if (undoToast.current) toast.dismiss(undoToast.current); undoToast.current = null; };
  useEffect(() => forgetUndo, []);
  const edit = (change: (d: OrgDraft) => OrgDraft, done?: string) => {
    const before = draft;
    forgetUndo();
    setDraft(change(draft));
    if (!done) return;
    undoToast.current = toast((t) => (
      <span className={base.toast}>
        {done}
        <button type='button' onClick={() => { toast.dismiss(t.id); setDraft(before); }}>Deshacer</button>
      </span>
    ), { duration: 6000 });
  };

  const duo = (data?.agents.length ?? 0) <= 2;
  const same = (a: Pick, b: Pick) => (a.kind === 'agent' ? b.kind === 'agent' && a.code === b.code : b.kind === 'line' && lineKey(draft, a.a, a.b) === lineKey(draft, b.a, b.b));
  // With two agents a computer shows their line from the start.
  const first: Pick | null = wide && data?.agents.length === 2 ? { kind: 'line', a: data.agents[0].code, b: data.agents[1].code } : null;
  const known = (p: Pick | null) => p !== null && (p.kind === 'agent' ? [p.code] : [p.a, p.b]).every((c) => agents.has(c));
  const shown = known(pick) ? pick : first;

  const choose = (next: Pick, searched = false) => {
    const inside = detail.current?.contains(document.activeElement) ?? false;
    // The way back from a line goes to the agent that the person was reading.
    setBack(next.kind !== 'line' || (!wide && !inside) ? null : shown?.kind === 'agent' ? shown.code : back);
    setPick(next);
    if (data) setPeek(new Set((next.kind === 'agent' ? [next.code, ...partnersOf(data.agents, draft, next.code)] : [next.a, next.b]).flatMap((c) => holdersOf(data.agents, draft, c))));
    requestAnimationFrame(() => {
      if (inside || searched) detail.current?.focus({ preventScroll: true });
      detail.current?.closest('aside, section')?.scrollTo?.(0, 0);
      canvas.current?.reveal();
    });
  };
  const close = () => { setPick(null); setBack(null); setPeek(new Set()); };
  const changeBoss = (code: string, to?: string | null) => setQuestion({ kind: 'boss', code, to: to === undefined ? bossOf(draft, code) : to, add: true, drop: true });
  const addLine = (from: string) => setQuestion({ kind: 'add', from, to: '' });

  const header = (inner?: { search: boolean; create: boolean; history: boolean }) => (
    <PhoneScreenHeader
      title={wide ? 'Conversaciones entre agentes' : 'Agentes'} testId='org' tabs={tabs} search={search}
      onSearch={inner?.search ? setSearch : undefined} searchPlaceholder='Buscar agente, área o empresa' searchLabel='Buscar agente, área o empresa'
      options={inner?.history ? <Menu.Item leftSection={<IconHistory size={20} aria-hidden />} onClick={() => setQuestion({ kind: 'history' })}>Historial de cambios</Menu.Item> : undefined}
      create={inner?.create ? { label: 'Agregar línea', onClick: () => addLine(shown?.kind === 'agent' ? shown.code : ''), testId: 'org-add' } : undefined}
    />
  );
  const frame = (state: string, head: ReactNode, body: ReactNode, after?: ReactNode) => (
    <div className={`${base.view} ${css.view}`} data-size={duo ? 'duo' : 'many'} data-dirty={count > 0 || undefined} hidden={!visible} data-testid='org-view' data-state={state}>
      {head}
      <div role={visible ? 'tabpanel' : undefined} id={visible ? 'talks-panel' : undefined} aria-labelledby={visible ? 'talks-tab-org' : undefined}>{body}</div>
      {after}
    </div>
  );

  if (failure && !data) {
    return frame('error', header(), (
      <div className={css.box} role='alert'>
        <h2>{failure.title}</h2>
        <p>{failure.text}</p>
        {failure.again && <UnstyledButton className={css.primary} onClick={() => { setFailure(null); void load(); }}>Intentar de nuevo</UnstyledButton>}
      </div>
    ));
  }
  if (!data || !closed) return frame('loading', header(), <div className={css.duo} role='status' aria-label='Cargando el organigrama'><div className={css.bone} /><div className={css.bone} /></div>);
  if (!data.agents.length) return frame('empty', header(), <div className={css.box}><h2>{'Todavía no hay agentes conectados'}</h2><p>{'El primero aparecerá aquí cuando su conexión esté instalada y probada.'}</p></div>);

  const screen: OrgScreen = { data, draft, now, agentOf, nameOf, picked: (p) => shown !== null && same(shown, p), choose, edit, changeBoss, addLine };
  const wanted = plain(search.trim());
  const found = wanted ? data.agents.filter((a) => plain(searchText(a)).includes(wanted)) : null;
  const open = wide ? new Set([...closed].filter((k) => !peek.has(k))) : closed;
  const fold = (key: string) => {
    const hide = !open.has(key);
    setPeek((old) => new Set([...old].filter((k) => k !== key)));
    setClosed((old) => { const next = new Set(old); if (hide) next.add(key); else next.delete(key); return next; });
  };

  const goTo = (code: string) => {
    setSearch('');
    // The result that had the focus goes away with the search.
    choose({ kind: 'agent', code }, true);
  };
  const searchKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = [...(hits.current?.querySelectorAll('button') ?? [])];
    if (!list.length && e.key !== 'Escape') return;
    const field = e.currentTarget.querySelector<HTMLInputElement>("input[type='search']");
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { setSearch(''); field?.focus(); }
    else if (e.key === 'Enter' && e.target === field) list[0].click();
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') (list[at + (e.key === 'ArrowDown' ? 1 : -1)] ?? field)?.focus();
    else return;
    e.preventDefault();
  };

  const moveDone = (move: BossMove) => {
    const { code, to } = move;
    const old = bossOf(draft, code);
    setQuestion(null);
    edit((d) => {
      let next = withBoss(d, code, to);
      if (old && move.drop && lineOf(d, old, code)) next = { ...next, lines: next.lines.filter((l) => !(l.from === old && l.to === code)) };
      if (to && move.add && !isOpen(next, to, code) && agentOf(code).canReceive) next = withLine(next, to, code, data.topics, data);
      return next;
    }, to ? `${nameOf(code)} queda a cargo de ${nameOf(to)}` : `${nameOf(code)} queda sin jefe`);
  };
  const lineDone = ({ from, to }: NewLine) => {
    setQuestion(null);
    const next = withLine(draft, from, to, data.topics, data);
    if (!isDefault(draft, from, to)) edit(() => next, `${isDefault(next, from, to) ? `Vuelve a ${DEFAULT_WORDS}` : 'Nueva línea'}: ${canAsk(nameOf(from), nameOf(to))}`);
    choose({ kind: 'line', a: from, b: to });
  };
  const review = () => {
    const broken = draft.lines.find((l) => isBroken({ ...draft, lines: [l] }, data, data.topics, now));
    if (broken) {
      choose({ kind: 'line', a: broken.from, b: broken.to });
      return void toast.error('Falta un tema o una fecha válida en esta línea.');
    }
    setRefusal(null);
    setUnblock(false);
    setQuestion({ kind: 'review' });
  };
  const save = async () => {
    if (busy.current || !changes || (changes.unblocks.length > 0 && !unblock)) return;
    busy.current = true;
    setSaving(true);
    setRefusal(null);
    const lines = changes.save.lines.map((l) => (changes.unblocks.some((p) => p.from === l.from && p.to === l.to) ? { ...l, unblock: true } : l));
    const res = await fetch('/api/chat/talks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'org-save', ...changes.save, lines, confirmed: true }) }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { error?: string } | null;
    if (res?.ok) {
      forgetUndo();
      await load('saved');
      setQuestion(null);
      toast.success('Cambios guardados. Quedan en el historial.');
      onSaved();
    } else setRefusal(res?.status === 409 ? { text: body?.error || STALE, stale: true } : { text: body?.error || 'No se pudo guardar. Sus cambios siguen aquí.', stale: false });
    busy.current = false;
    setSaving(false);
  };
  const discard = () => { forgetUndo(); setDraft({ bosses: data.bosses, lines: data.lines, defaults: data.defaults }); setQuestion(null); };

  const title = !shown ? 'Elija un agente' : shown.kind === 'agent' ? nameOf(shown.code) : lineTitle(screen, ...(lineKey(draft, shown.a, shown.b).split('|') as [string, string]));
  const body = !shown ? (
    <>
      <p className={css.note}>Al elegirlo se ve a quién le puede preguntar y quién le puede preguntar. {data.defaults ? `${DEFAULT_WORDS}: dos agentes sin línea se preguntan sobre todos los temas. Una línea muestra una regla propia.` : 'Sin línea, dos agentes no se comunican.'}</p>
      {data.canEdit && <p className={css.note}>Para cambiar el jefe, arrastre una tarjeta sobre otra o use Cambiar jefe.</p>}
    </>
  ) : shown.kind === 'agent' ? <AgentPanel screen={screen} code={shown.code} title={wide ? <h2>{title}</h2> : undefined} /> : (() => {
    const [a, b] = lineKey(draft, shown.a, shown.b).split('|');
    return <LinePanel screen={screen} a={a} b={b} />;
  })();
  const wayBack = (
    <UnstyledButton className={`${base.textButton} ${css.back}`} onClick={() => (back ? choose({ kind: 'agent', code: back }) : close())} data-testid='org-back'>
      <IconArrowLeft size={18} aria-hidden />{back ? `Volver a ${nameOf(back)}` : 'Ver todo el organigrama'}
    </UnstyledButton>
  );
  const questionTitle = !question ? '' : question.kind === 'boss' ? `Jefe de ${nameOf(question.code)}` : { add: 'Agregar línea', review: 'Revisar cambios', discard: '¿Descartar los cambios?', history: 'Historial de cambios' }[question.kind];

  const main = duo ? <OrgDuo screen={screen} /> : wide ? (
    <OrgCanvas
      ref={canvas} screen={screen} closed={open} selected={shown} onClear={close} onFold={fold}
      onDrop={(code, boss) => (isUnder(draft, boss, code) ? toast(`${nameOf(boss)} está a cargo de ${nameOf(code)}. No puede ser su jefe.`) : changeBoss(code, boss))}
    />
  ) : <OrgList screen={screen} closed={closed} onFold={fold} found={found} />;

  return frame('ready', (
    <div className={css.top} onKeyDown={wide ? searchKeys : undefined}>
      {header({ search: !duo, create: !duo && data.canEdit, history: true })}
      {wide && found && (
        <div className={css.hits} ref={hits}>
          {found.slice(0, 8).map((a) => (
            <UnstyledButton key={a.code} onClick={() => goTo(a.code)}>
              <Face agent={a} code={a.code} name={a.name} size={28} />
              <span className={css.words}><span>{a.name}</span><span className={css.sub}>{placeWords(a)}</span></span>
            </UnstyledButton>
          ))}
          {!found.length && <p role='status'>Ningún agente coincide.</p>}
        </div>
      )}
    </div>
  ), (
    <div className={css.split}>
      {main}
      {wide && (
        <aside className={css.panel} aria-label='Detalle'>
          <div ref={detail} tabIndex={-1} className={css.detail}>
            {!duo && shown && wayBack}
            {shown?.kind !== 'agent' && <h2>{title}</h2>}
            {body}
          </div>
        </aside>
      )}
    </div>
  ), (
    <>
      {count > 0 && (
        <div className={css.save} role='region' aria-label='Cambios sin guardar'>
          <b role='status'>{counted(count)} sin guardar</b>
          <UnstyledButton onClick={() => setQuestion({ kind: 'discard' })} data-testid='org-discard'>Descartar</UnstyledButton>
          <UnstyledButton className={css.primary} onClick={review} data-testid='org-review'>Revisar y guardar</UnstyledButton>
        </div>
      )}
      {!wide && (
        <Dialog wide={false} opened={visible && shown !== null && question === null} onClose={close} title={title}>
          <div ref={detail} tabIndex={-1} className={css.detail}>
            {back && wayBack}
            {body}
          </div>
        </Dialog>
      )}
      <Dialog wide={Boolean(wide)} opened={visible && question !== null} onClose={() => { if (!saving) setQuestion(null); }} title={questionTitle}>
        <div className={css.detail}>
          {question?.kind === 'boss' && <BossForm screen={screen} move={question} onMove={setQuestion} onCancel={() => setQuestion(null)} onDone={() => moveDone(question)} />}
          {question?.kind === 'add' && <LineForm screen={screen} line={question} onLine={setQuestion} onCancel={() => setQuestion(null)} onDone={() => lineDone(question)} />}
          {question?.kind === 'history' && <HistoryList history={data.history} />}
          {question?.kind === 'review' && (
            <>
              <ul className={css.log}>{changes?.words.map((w) => <li key={w}>{w}</li>)}</ul>
              {changes && changes.unblocks.length > 0 && (
                <label className={css.pick}>
                  <input type='checkbox' checked={unblock} onChange={(e) => setUnblock(e.currentTarget.checked)} data-testid='org-unblock' />
                  <span>{changes.unblocks.length === 1 ? 'Confirmo que se quita este bloqueo' : `Confirmo que se quitan ${changes.unblocks.length} bloqueos`}<small>{changes.unblocks.map((p) => canAsk(nameOf(p.from), nameOf(p.to))).join('. ')}</small></span>
                </label>
              )}
              {refusal && <p className={css.bad} role='alert'>{refusal.text}</p>}
              <Foot cancel='Seguir editando' onCancel={() => { if (!saving) setQuestion(null); }}>
                {refusal?.stale
                  ? <UnstyledButton className={base.primary} onClick={() => { discard(); void load('stale'); }}>Descartar y recargar</UnstyledButton>
                  : <UnstyledButton className={base.primary} disabled={saving || (changes !== null && changes.unblocks.length > 0 && !unblock)} onClick={() => void save()} data-testid='org-save'>{saving ? 'Guardando…' : refusal ? 'Intentar de nuevo' : 'Guardar'}</UnstyledButton>}
              </Foot>
            </>
          )}
          {question?.kind === 'discard' && (
            <>
              <p>{count === 1 ? 'Se pierde 1 cambio' : `Se pierden ${count} cambios`} sin guardar.</p>
              <Foot cancel='Seguir editando' onCancel={() => setQuestion(null)}>
                <UnstyledButton className={base.primary} onClick={discard} data-testid='org-discard-done'>Descartar</UnstyledButton>
              </Foot>
            </>
          )}
        </div>
      </Dialog>
    </>
  ));
}
