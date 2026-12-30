'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader, Menu, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconCheck, IconChevronDown } from '@tabler/icons-react';
import toast from 'react-hot-toast';
import PhoneScreenHeader from '../../ui/phone/PhoneScreenHeader';
import {
  EVERYONE, KINDS, PAGE, RESULTS, active, addPage, agentsWithout, changeOf, clock, covered, exchangeGroups, exchangeKey, exchangeNotes, exchangeTitle, flipped, keyOf, permissionGroups, permissionNotes, timeline, toggleTopic, withoutNote,
  type GroupBy, type KindFilter, type PermissionChange, type PermissionForm as Form, type ResultFilter, type TalkPermission, type TalkTopic, type TalksData,
} from '../../../lib/agent-talks/view';
import ExchangeDetail from './ExchangeDetail';
import PermissionDetail from './PermissionDetail';
import PermissionForm from './PermissionForm';
import { Dialog, Face, Notes, Switch } from './parts';
import css from './talks.module.css';

type Tab = 'permissions' | 'exchanges';
type Editing = { kind: 'form'; edited: TalkPermission | null; start?: Partial<Form> } | { kind: 'block'; general: TalkPermission };

async function read(query = ''): Promise<{ data: TalksData } | { error: string; again: boolean }> {
  const res = await fetch(`/api/chat/talks${query}`, { cache: 'no-store' }).catch(() => null);
  const body = (await res?.json().catch(() => null)) as (TalksData & { error?: string }) | null;
  if (res?.ok && body) return { data: body };
  if (res?.status === 404) return { error: 'Las conversaciones entre agentes están apagadas.', again: false };
  return { error: body?.error || 'No se pudieron cargar los permisos.', again: res?.status !== 403 && res?.status !== 401 };
}

/**
 * Who can ask whom and what they asked. It takes no chrome from the page, so it also fits as a tab of another screen.
 * Phone: a list, and the detail in a sheet. Computer: the list and the detail side by side.
 */
export default function TalksView() {
  const wide = useMediaQuery('(min-width: 992px)', false, { getInitialValueInEffect: true });
  const [data, setData] = useState<TalksData | null>(null);
  const [failure, setFailure] = useState<{ error: string; again: boolean } | null>(null);
  const [more, setMore] = useState({ questions: false, reports: false });
  const [loadingMore, setLoadingMore] = useState(false);
  const [tab, setTab] = useState<Tab>('permissions');
  const [search, setSearch] = useState('');
  const [by, setBy] = useState<GroupBy>('asks');
  const [result, setResult] = useState<ResultFilter>('all');
  const [kind, setKind] = useState<KindFilter>('all');
  const [pair, setPair] = useState<TalkPermission | null>(null);
  const [closed, setClosed] = useState<string[]>([]);
  const [showRest, setShowRest] = useState(false);
  const [chosen, setChosen] = useState<Record<Tab, string | null>>({ permissions: null, exchanges: null });
  const [editing, setEditing] = useState<Editing | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(async () => {
    const answer = await read();
    if ('error' in answer) return setFailure(answer);
    setFailure(null);
    setNow(new Date());
    setData(answer.data);
    setMore({ questions: answer.data.questions.length === PAGE, reports: answer.data.reports.length === PAGE });
  }, []);
  useEffect(() => void load(), [load]);

  const save = async (change: PermissionChange, done: string, undo?: PermissionChange) => {
    if (busy.current) return false;
    busy.current = true;
    setSaving(true);
    const res = await fetch('/api/chat/talks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'permission', ...change, confirmed: true }) }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { error?: string } | null;
    if (res?.ok) {
      // The record of questions keeps its loaded pages.
      const fresh = await read();
      if ('data' in fresh) {
        setNow(new Date());
        setData((old) => ({ ...fresh.data, questions: addPage(fresh.data.questions, old?.questions ?? []), reports: addPage(fresh.data.reports, old?.reports ?? []) }));
      }
      toast.success((t) => (
        <span className={css.toast}>
          {done}
          {undo && <UnstyledButton onClick={() => { toast.dismiss(t.id); void save(undo, 'Cambio deshecho'); }}>Deshacer</UnstyledButton>}
        </span>
      ), { duration: undo ? 6000 : 3000 });
    } else toast.error(body?.error || 'No se guardó el cambio. Intente de nuevo.');
    busy.current = false;
    setSaving(false);
    return Boolean(res?.ok);
  };

  const target = (p: TalkPermission) => (p.to === null ? 'todos' : p.toName);
  const flip = (p: TalkPermission) => {
    const next = flipped(p, now, covered(p, data?.permissions ?? [], now), data?.topics);
    if (!next) return setEditing({ kind: 'form', edited: p });
    void save(next, `${p.fromName} ${next.blocked ? 'ya no puede' : 'ya puede'} preguntar a ${target(p)}`, changeOf(p));
  };
  const flipTopic = (p: TalkPermission, topic: TalkTopic) => {
    const topics = toggleTopic(p.topics, topic, data?.topics ?? []);
    if (!topics) return setEditing({ kind: 'form', edited: p, start: { topics: [...p.topics.map((g) => g.topic), topic.id], company: '' } });
    // A permission that ended, or that has no end, needs a date first.
    if (!active(p, now) || p.endsAt === null) return setEditing({ kind: 'form', edited: p, start: { topics: topics.map((g) => g.topic) } });
    void save({ ...changeOf(p), topics }, `${topic.label}: ${topics.length > p.topics.length ? 'permitido' : topic.explicit ? 'apagado' : 'pide autorización'}`, changeOf(p));
  };

  const groups = useMemo(() => (data ? permissionGroups(data, by, search, now) : []), [data, by, search, now]);
  const rest = useMemo(() => (data ? agentsWithout(data, by, search) : []), [data, by, search]);
  const all = useMemo(() => (data ? timeline(data.questions, data.reports, more) : []), [data, more]);
  const days = useMemo(() => exchangeGroups(all, { search, result, kind, pair }, now), [all, search, result, kind, pair, now]);

  if (failure || !data) {
    return (
      <div className={css.view}>
        <PhoneScreenHeader title='Agentes' testId='talks' />
        <div className={css.empty} role={failure ? 'alert' : 'status'} data-testid='talks-state'>
          {failure ? <p>{failure.error}</p> : <Loader aria-label='Cargando' />}
          {failure?.again && <UnstyledButton className={css.textButton} onClick={() => { setFailure(null); void load(); }}>Intentar de nuevo</UnstyledButton>}
        </div>
      </div>
    );
  }

  const byCode = new Map(data.agents.map((a) => [a.code, a]));
  const rows = groups.flatMap((g) => g.rows);
  const items = days.flatMap((d) => d.items);
  // A computer always shows a detail; a phone shows it only after a tap.
  const permission = data.permissions.find((p) => keyOf(p) === chosen.permissions) ?? (wide ? rows[0] : undefined);
  const exchange = items.find((e) => exchangeKey(e) === chosen.exchanges) ?? (wide ? items[0] : undefined);
  const choose = (key: string | null) => setChosen((c) => ({ ...c, [tab]: key }));
  const inPair = (p: TalkPermission) => all.filter((e) => e.from === p.from && (p.to === null || e.to === p.to)).length;
  const restOpen = showRest || search.trim() !== '';
  const filters = tab === 'exchanges' ? [result !== 'all' && RESULTS.find((r) => r.value === result)!.label, kind !== 'all' && KINDS.find((k) => k.value === kind)!.label, pair && `${pair.fromName} y ${target(pair)}`].filter(Boolean) : [];
  const clear = () => { setResult('all'); setKind('all'); setPair(null); };

  const loadMore = async () => {
    setLoadingMore(true);
    const cursor = [more.questions && `before=${data.questions.at(-1)!.id}`, more.reports && `beforeReport=${data.reports.at(-1)!.id}`].filter(Boolean).join('&');
    const answer = await read(`?${cursor}`);
    setLoadingMore(false);
    if ('error' in answer) return void toast.error(answer.error);
    setData((old) => ({ ...answer.data, questions: more.questions ? addPage(old!.questions, answer.data.questions) : old!.questions, reports: more.reports ? addPage(old!.reports, answer.data.reports) : old!.reports }));
    setMore((m) => ({ questions: m.questions && answer.data.questions.length === PAGE, reports: m.reports && answer.data.reports.length === PAGE }));
  };

  const option = <V extends string>(value: V, label: string, current: V, pick: (v: V) => void) => (
    <Menu.Item key={value} role='menuitemradio' aria-checked={value === current} rightSection={value === current ? <IconCheck size={18} aria-hidden /> : null} onClick={() => pick(value)}>
      {label}
    </Menu.Item>
  );
  const options = tab === 'permissions' ? (
    <>
      <Menu.Label>Agrupar por</Menu.Label>
      {option<GroupBy>('asks', 'Quién pregunta', by, setBy)}
      {option<GroupBy>('answers', 'Quién responde', by, setBy)}
    </>
  ) : (
    <>
      <Menu.Label>Tipo</Menu.Label>
      {KINDS.map((k) => option(k.value, k.label, kind, setKind))}
      <Menu.Label>Resultado</Menu.Label>
      {RESULTS.map((r) => option(r.value, r.label, result, setResult))}
    </>
  );

  const detail = tab === 'permissions'
    ? permission && {
        key: keyOf(permission), title: `${permission.fromName} pregunta a ${target(permission)}`,
        body: (
          <PermissionDetail
            permission={permission} topics={data.topics} now={now} count={inPair(permission)} underGeneral={covered(permission, data.permissions, now)} busy={saving}
            onTopic={(t) => flipTopic(permission, t)} onEdit={() => setEditing({ kind: 'form', edited: permission })} onToggle={() => flip(permission)}
            onBlockOne={() => setEditing({ kind: 'block', general: permission })}
            onConversations={() => { clear(); setSearch(''); setPair(permission); setChosen({ permissions: null, exchanges: null }); setTab('exchanges'); }}
          />
        ),
      }
    : exchange && { key: exchangeKey(exchange), title: exchangeTitle(exchange), body: <ExchangeDetail key={exchangeKey(exchange)} exchange={exchange} canRead={data.canReadTexts} timeoutSeconds={data.timeoutSeconds} /> };

  const switchTab = (next: Tab) => { setTab(next); setSearch(''); };

  return (
    <div className={css.view} data-testid='talks-view'>
      <PhoneScreenHeader
        title={wide ? 'Conversaciones entre agentes' : 'Agentes'}
        search={search} onSearch={setSearch}
        searchPlaceholder={tab === 'permissions' ? 'Buscar agente' : 'Buscar agente, persona o tema'}
        searchLabel={tab === 'permissions' ? 'Buscar agente' : 'Buscar agente, persona o tema'}
        options={options} create={{ label: 'Agregar permiso', onClick: () => setEditing({ kind: 'form', edited: null }), testId: 'talks-add' }} testId='talks'
      />
      <div className={css.tabs} role='tablist' aria-label='Conversaciones entre agentes'>
        {([['permissions', 'Permisos'], ['exchanges', 'Conversaciones']] as const).map(([value, label]) => (
          <UnstyledButton
            key={value} role='tab' id={`talks-tab-${value}`} aria-selected={tab === value} aria-controls='talks-panel' tabIndex={tab === value ? 0 : -1} data-testid={`talks-tab-${value}`} onClick={() => switchTab(value)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              const next = value === 'permissions' ? 'exchanges' : 'permissions';
              switchTab(next);
              document.getElementById(`talks-tab-${next}`)?.focus();
            }}
          >
            {label}
          </UnstyledButton>
        ))}
      </div>

      <div className={css.split} role='tabpanel' id='talks-panel' aria-labelledby={`talks-tab-${tab}`}>
        <div>
          {filters.length > 0 && (
            <div className={css.filterLine}>
              <span>{filters.join('. ')}</span>
              <UnstyledButton className={css.textButton} onClick={clear}>Limpiar</UnstyledButton>
            </div>
          )}

          {tab === 'permissions' ? (
            <>
              {groups.map((g) => (
                <section key={g.key} className={css.group}>
                  <h2>
                    <UnstyledButton className={css.toggle} aria-expanded={!closed.includes(g.key)} onClick={() => setClosed((c) => (c.includes(g.key) ? c.filter((k) => k !== g.key) : [...c, g.key]))}>
                      {g.title} <span>{g.count}</span>
                      <IconChevronDown size={20} aria-hidden />
                    </UnstyledButton>
                  </h2>
                  {!closed.includes(g.key) && (
                    <ul className={css.list}>
                      {g.rows.map((p) => {
                        const [code, name] = by === 'asks' ? [p.to, p.toName ?? 'Todos los agentes'] : [p.from, p.fromName];
                        return (
                          <li key={keyOf(p)} className={`${css.item} ${active(p, now) ? '' : css.off}`}>
                            <UnstyledButton className={css.row} aria-current={wide && permission === p ? true : undefined} onClick={() => choose(keyOf(p))} data-testid={`talks-row-${keyOf(p)}`}>
                              <Face agent={code ? byCode.get(code) : undefined} code={code} name={name} />
                              <span className={css.main}>
                                <span className={css.name}>{name}</span>
                                <Notes notes={permissionNotes(p, now, covered(p, data.permissions, now), data.topics)} />
                              </span>
                            </UnstyledButton>
                            <Switch on={active(p, now)} label={`${p.fromName} puede preguntar a ${target(p)}`} busy={saving} onFlip={() => flip(p)} />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              ))}
              {groups.length === 0 && rest.length === 0 && <p className={css.empty}>Ningún agente coincide</p>}
              {data.permissions.length === 0 && !search.trim() && <p className={css.empty}>Todavía no hay permisos. Use el botón + para agregar el primero.</p>}
              {rest.length > 0 && (
                <div className={css.rest}>
                  {!search.trim() && (
                    <UnstyledButton className={css.textButton} aria-expanded={showRest} onClick={() => setShowRest((s) => !s)}>
                      {showRest ? 'Ocultar' : 'Ver'} {rest.length === 1 ? 'el agente que no tiene permisos' : `los ${rest.length} que no tienen permisos`}
                    </UnstyledButton>
                  )}
                  {restOpen && (
                    <ul className={css.list}>
                      {rest.map((a) => {
                        const guarded = by === 'answers' && !a.canReceive;
                        const inside = (
                          <>
                            <Face agent={a} code={a.code} name={a.name} />
                            <span className={css.main}>
                              <span className={css.name}>{a.name}</span>
                              <span className={css.sub}>{withoutNote(data, a, by, now)}</span>
                            </span>
                          </>
                        );
                        return (
                          <li key={a.code} className={css.item}>
                            {guarded ? <div className={css.row}>{inside}</div> : (
                              <UnstyledButton className={css.row} onClick={() => setEditing({ kind: 'form', edited: null, start: by === 'asks' ? { from: a.code } : { to: a.code } })}>{inside}</UnstyledButton>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              {days.map((d) => (
                <section key={d.title} className={css.group}>
                  <h2 className={css.day}>{d.title}</h2>
                  <ul className={css.list}>
                    {d.items.map((e) => (
                      <li key={exchangeKey(e)} className={css.item}>
                        <UnstyledButton className={css.row} aria-current={wide && exchange === e ? true : undefined} onClick={() => choose(exchangeKey(e))} data-testid={`talks-row-${exchangeKey(e)}`}>
                          <Face agent={byCode.get(e.from)} code={e.from} name={e.fromName} />
                          <span className={css.main}>
                            <span className={css.name}>{exchangeTitle(e)}</span>
                            <Notes notes={exchangeNotes(e)} />
                          </span>
                          <time className={css.time} dateTime={e.at}>{clock(e.at)}</time>
                        </UnstyledButton>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {days.length === 0 && <p className={css.empty}>{all.length === 0 ? 'Todavía no hay conversaciones entre agentes' : 'Ninguna conversación coincide'}</p>}
              {(more.questions || more.reports) && (
                <UnstyledButton className={css.textButton} disabled={loadingMore} onClick={loadMore}>{loadingMore ? 'Cargando…' : 'Ver anteriores'}</UnstyledButton>
              )}
            </>
          )}
        </div>
        {wide && detail && (
          <aside className={css.panel} aria-label='Detalle'>
            <h2>{detail.title}</h2>
            {detail.body}
          </aside>
        )}
      </div>

      {!wide && (
        <Dialog wide={false} opened={Boolean(detail) && editing === null} onClose={() => choose(null)} title={detail?.title ?? ''}>
          {detail?.body}
        </Dialog>
      )}
      <Dialog wide={Boolean(wide)} opened={editing !== null} onClose={() => setEditing(null)} title={editing?.kind === 'block' ? 'Bloquear un agente' : editing?.edited ? 'Cambiar límites' : 'Agregar permiso'}>
        {editing?.kind === 'form' && (
          <PermissionForm
            data={data} edited={editing.edited} start={editing.start} busy={saving} onCancel={() => setEditing(null)}
            onSave={async (change) => {
              const names = [byCode.get(change.from)?.name ?? '', change.to === null ? 'todos' : byCode.get(change.to)?.name ?? ''];
              if (await save(change, editing.edited ? 'Límites guardados' : `${names[0]} ya puede preguntar a ${names[1]}`)) {
                setEditing(null);
                if (wide) setChosen((c) => ({ ...c, permissions: `${change.from}>${change.to ?? EVERYONE}` }));
              }
            }}
          />
        )}
        {editing?.kind === 'block' && (
          <BlockOne
            data={data} general={editing.general} busy={saving} onCancel={() => setEditing(null)}
            onBlock={async (code) => {
              const before = data.permissions.find((p) => p.from === editing.general.from && p.to === code);
              const base: PermissionChange = before ? changeOf(before) : { from: editing.general.from, to: code, blocked: true, allTopics: false, topics: [], maxPerDay: editing.general.maxPerDay, endsAt: null };
              if (await save({ ...base, blocked: true }, `${editing.general.fromName} ya no puede preguntar a ${byCode.get(code)?.name}`, before && changeOf(before))) setEditing(null);
            }}
          />
        )}
      </Dialog>
    </div>
  );
}

function BlockOne({ data, general, busy, onCancel, onBlock }: { data: TalksData; general: TalkPermission; busy: boolean; onCancel: () => void; onBlock: (code: string) => void }) {
  const [code, setCode] = useState('');
  const blocked = new Set(data.permissions.filter((p) => p.from === general.from && p.blocked).map((p) => p.to));
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (code) onBlock(code); }}>
      <p className={css.explain}>{general.fromName} no podrá preguntarle. Los demás permisos no cambian.</p>
      <label className={css.field}>
        <span>Agente</span>
        <select value={code} required onChange={(e) => setCode(e.currentTarget.value)}>
          <option value=''>Elija un agente</option>
          {data.agents.filter((a) => a.code !== general.from && a.canReceive && !blocked.has(a.code)).map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}
        </select>
      </label>
      <div className={css.foot}>
        <UnstyledButton type='button' onClick={onCancel}>Cancelar</UnstyledButton>
        <UnstyledButton type='submit' className={css.primary} disabled={busy}>{busy ? 'Guardando…' : 'Bloquear'}</UnstyledButton>
      </div>
    </form>
  );
}
