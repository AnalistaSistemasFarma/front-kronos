'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Loader, Menu, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconCheck, IconChevronDown } from '@tabler/icons-react';
import toast from 'react-hot-toast';
import PhoneScreenHeader from '../../ui/phone/PhoneScreenHeader';
import {
  KINDS, PAGE, RESULTS, active, addPage, agentsWithout, changeOf, clock, defaultChange, exchangeGroups, exchangeKey, exchangeRow, exchangeTitle, flipped, keyOf, permissionGroups, permissionNotes, timeline, toggleTopic, withoutNote,
  type GroupBy, type KindFilter, type PermissionChange, type PermissionForm as Form, type ResultFilter, type TalkPermission, type TalkTopic, type TalksData,
} from '../../../lib/agent-talks/view';
import { companyLabel } from '../../../lib/agent-controls/wording';
import ExchangeDetail from './ExchangeDetail';
import PermissionDetail from './PermissionDetail';
import PermissionForm from './PermissionForm';
import { Dialog, Face, Notes, Switch } from './parts';
import css from './talks.module.css';

export type RecordTab = 'permissions' | 'exchanges';
type Editing = { edited: TalkPermission | null; start?: Partial<Form> };

async function read(texts: boolean, cursor = ''): Promise<{ data: TalksData } | { error: string; again: boolean }> {
  const res = await fetch(`/api/chat/talks?${[texts && 'texts=1', cursor].filter(Boolean).join('&')}`, { cache: 'no-store' }).catch(() => null);
  const body = (await res?.json().catch(() => null)) as (TalksData & { error?: string }) | null;
  if (res?.ok && body) return { data: body };
  if (res?.status === 404) return { error: 'Las conversaciones entre agentes están apagadas.', again: false };
  return { error: body?.error || 'No se pudieron cargar los permisos.', again: res?.status !== 403 && res?.status !== 401 };
}

/**
 * The permissions one by one, and what the agents asked. Phone: a list, and the detail in a sheet. Computer: side by side.
 * Without a tab it draws nothing and keeps its place.
 */
export default function TalkRecords({ tab, tabs, onTab, changed }: { tab: RecordTab | null; tabs: ReactNode; onTab: (tab: RecordTab) => void; /** Goes up when the chart saved. */ changed: number }) {
  const wide = useMediaQuery('(min-width: 992px)', false, { getInitialValueInEffect: true });
  const [data, setData] = useState<TalksData | null>(null);
  // Each text of the list is recorded for its reader, so the page asks for them only while a reader has the list open.
  const readsList = tab === 'exchanges' && Boolean(data?.canReadTexts);
  const listOpen = useRef(false);
  useEffect(() => { listOpen.current = readsList; }, [readsList]);
  // False also after a refresh from another tab: that one came without texts.
  const [textsReady, setTextsReady] = useState(false);
  const [failure, setFailure] = useState<{ error: string; again: boolean } | null>(null);
  const [more, setMore] = useState({ questions: false, reports: false });
  const [loadingMore, setLoadingMore] = useState(false);
  const [search, setSearch] = useState('');
  const [by, setBy] = useState<GroupBy>('asks');
  const [result, setResult] = useState<ResultFilter>('all');
  const [kind, setKind] = useState<KindFilter>('all');
  const [pair, setPair] = useState<TalkPermission | null>(null);
  const [closed, setClosed] = useState<string[]>([]);
  const [showRest, setShowRest] = useState(false);
  const [chosen, setChosen] = useState<Record<RecordTab, string | null>>({ permissions: null, exchanges: null });
  // The row the person just chose. Its detail uses it one time to load the complete text, because that reading is recorded.
  const [toRead, setToRead] = useState<string | null>(null);
  const choiceUsed = useCallback(() => setToRead(null), []);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [now, setNow] = useState(() => new Date());

  // Only the last load counts: an older one, without texts, can end later.
  const lastLoad = useRef(0);
  const load = useCallback(async () => {
    const turn = ++lastLoad.current;
    const texts = listOpen.current;
    const answer = await read(texts);
    if (turn !== lastLoad.current) return;
    if ('error' in answer) return setFailure(answer);
    setFailure(null);
    setNow(new Date());
    setData(answer.data);
    setTextsReady(texts);
    setMore({ questions: answer.data.questions.length === PAGE, reports: answer.data.reports.length === PAGE });
  }, []);
  useEffect(() => void load(), [load, changed]);
  useEffect(() => { if (readsList && !textsReady) void load(); }, [readsList, textsReady, load]);
  useEffect(() => setSearch(''), [tab]);

  /** `before`: what the person saw. The server refuses the change when another person changed it since then. */
  const save = async (change: PermissionChange, done: string, before: PermissionChange | null, undo = false) => {
    if (busy.current) return false;
    busy.current = true;
    setSaving(true);
    const res = await fetch('/api/chat/talks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'permission', ...change, before, confirmed: true }) }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { error?: string; saved?: PermissionChange } | null;
    if (res?.ok) {
      // The record of questions keeps its loaded pages.
      const texts = listOpen.current;
      const fresh = await read(texts);
      if ('data' in fresh) {
        setTextsReady(texts);
        setNow(new Date());
        setData((old) => ({ ...fresh.data, questions: addPage(fresh.data.questions, old?.questions ?? []), reports: addPage(fresh.data.reports, old?.reports ?? []) }));
      }
      toast.success((t) => (
        <span className={css.toast}>
          {done}
          {undo && before && <button type='button' onClick={() => { toast.dismiss(t.id); void save(before, 'Cambio deshecho', body?.saved ?? change); }}>Deshacer</button>}
        </span>
      ), { duration: undo ? 6000 : 3000 });
    } else {
      toast.error(body?.error || 'No se guardó el cambio. Intente de nuevo.');
      // The page had old data: it shows what the other person left, and the form with the old values goes away.
      if (res?.status === 409) { setEditing(null); void load(); }
    }
    busy.current = false;
    setSaving(false);
    return Boolean(res?.ok);
  };

  const target = (p: TalkPermission) => (p.to === null ? 'todos' : p.toName);
  const toDefault = (p: TalkPermission) => void save(defaultChange(p), `Vuelve a Abierto por defecto: ${p.fromName} puede preguntar a ${target(p)}`, changeOf(p), true);
  const flip = (p: TalkPermission) => {
    const next = flipped(p, now, data?.topics, data?.openByDefault);
    if (!next) return setEditing({ edited: p });
    if (data?.openByDefault && p.blocked && p.to !== null) return toDefault(p);
    void save(next, `${p.fromName} ${next.blocked ? 'ya no puede' : 'ya puede'} preguntar a ${target(p)}`, changeOf(p), true);
  };
  const flipTopic = (p: TalkPermission, topic: TalkTopic) => {
    const topics = toggleTopic(p.topics, topic, data?.topics ?? []);
    if (!topics) return setEditing({ edited: p, start: { topics: [...p.topics.map((g) => g.topic), topic.id], company: '' } });
    // A permission that ended needs a new date first, and an explicit topic never goes without one.
    if (!active(p, now) || (topic.explicit && p.endsAt === null)) return setEditing({ edited: p, start: { topics: topics.map((g) => g.topic) } });
    void save({ ...changeOf(p), topics }, `${topic.label}: ${topics.length > p.topics.length ? 'permitido' : 'apagado'}`, changeOf(p), true);
  };

  const groups = useMemo(() => (data ? permissionGroups(data, by, search, now) : []), [data, by, search, now]);
  const rest = useMemo(() => (data ? agentsWithout(data, by, search) : []), [data, by, search]);
  const all = useMemo(() => (data ? timeline(data.questions, data.reports, more) : []), [data, more]);
  const days = useMemo(() => exchangeGroups(all, { search, result, kind, pair }, now), [all, search, result, kind, pair, now]);

  if (!tab) return null;
  if (failure || !data || (readsList && !textsReady)) {
    return (
      <div className={css.view}>
        <PhoneScreenHeader title={wide ? 'Conversaciones entre agentes' : 'Agentes'} testId='talks' tabs={tabs} />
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
    const answer = await read(readsList, cursor);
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
            permission={permission} topics={data.topics} now={now} count={inPair(permission)} canEdit={data.canEdit} busy={saving} openByDefault={data.openByDefault === true}
            onTopic={(t) => flipTopic(permission, t)} onEdit={() => setEditing({ edited: permission })} onToggle={() => flip(permission)} onDefault={() => toDefault(permission)}
            onConversations={() => { clear(); setSearch(''); setPair(permission); setChosen({ permissions: null, exchanges: null }); onTab('exchanges'); }}
          />
        ),
      }
    : exchange && { key: exchangeKey(exchange), title: exchangeTitle(exchange), body: <ExchangeDetail key={exchangeKey(exchange)} exchange={exchange} canRead={data.canReadTexts} timeoutSeconds={data.timeoutSeconds} permissions={data.permissions} openByDefault={data.openByDefault} chosen={toRead === exchangeKey(exchange)} onChosen={choiceUsed} /> };

  return (
    <div className={css.view} data-testid='talks-view'>
      <PhoneScreenHeader
        tabs={tabs}
        title={wide ? 'Conversaciones entre agentes' : 'Agentes'}
        search={search} onSearch={setSearch}
        searchPlaceholder={tab === 'permissions' ? 'Buscar agente' : 'Buscar agente, persona o tema'}
        searchLabel={tab === 'permissions' ? 'Buscar agente' : 'Buscar agente, persona o tema'}
        options={options} create={data.canEdit ? { label: 'Agregar permiso', onClick: () => setEditing({ edited: null }), testId: 'talks-add' } : undefined} testId='talks'
      />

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
              {data.openByDefault && <p className={css.explain} data-testid='talks-default'>Abierto por defecto: sin un permiso en esta lista, un agente puede preguntar sobre todos los temas. Un permiso de esta lista reemplaza esa regla.</p>}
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
                                <Notes notes={permissionNotes(p, now, data.topics, data.openByDefault)} />
                              </span>
                            </UnstyledButton>
                            {data.canEdit && <Switch on={active(p, now)} label={`${p.fromName} puede preguntar a ${target(p)}`} busy={saving} onFlip={() => flip(p)} />}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              ))}
              {groups.length === 0 && rest.length === 0 && <p className={css.empty}>Ningún agente coincide</p>}
              {data.permissions.length === 0 && !search.trim() && <p className={css.empty}>{data.openByDefault ? 'Todavía no hay límites.' : 'Todavía no hay permisos.'}{data.canEdit && ' Use el botón + para agregar el primero.'}</p>}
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
                        const fixed = !data.canEdit || (by === 'answers' && !a.canReceive);
                        const inside = (
                          <>
                            <Face agent={a} code={a.code} name={a.name} />
                            <span className={css.main}>
                              <span className={css.name}>{a.name}</span>
                              <span className={css.sub}>{withoutNote(a, by, data.canEdit, data.openByDefault)}</span>
                            </span>
                          </>
                        );
                        return (
                          <li key={a.code} className={css.item}>
                            {fixed ? <div className={css.row}>{inside}</div> : (
                              <UnstyledButton className={css.row} onClick={() => setEditing({ edited: null, start: by === 'asks' ? { from: a.code } : { to: a.code } })}>{inside}</UnstyledButton>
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
                    {d.items.map((e) => {
                      const row = exchangeRow(e, companyLabel);
                      return (
                      <li key={exchangeKey(e)} className={css.item}>
                        <UnstyledButton className={`${css.row} ${row.about ? css.withText : ''}`} aria-current={wide && exchange === e ? true : undefined} onClick={() => { choose(exchangeKey(e)); setToRead(exchangeKey(e)); }} data-testid={`talks-row-${exchangeKey(e)}`}>
                          <Face agent={byCode.get(e.from)} code={e.from} name={e.fromName} />
                          <span className={css.main}>
                            <span className={css.name}>{row.title}</span>
                            {row.notes.length > 0 && <Notes notes={row.notes} />}
                            {row.about && <span className={css.about}>{row.about}</span>}
                          </span>
                          <time className={css.time} dateTime={e.at}>{clock(e.at)}</time>
                        </UnstyledButton>
                      </li>
                      );
                    })}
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
      <Dialog wide={Boolean(wide)} opened={editing !== null} onClose={() => setEditing(null)} title={editing?.edited ? 'Cambiar límites' : 'Agregar permiso'}>
        {editing && (
          <PermissionForm
            data={data} edited={editing.edited} start={editing.start} busy={saving} onCancel={() => setEditing(null)}
            onSave={async (change) => {
              const names = [byCode.get(change.from)?.name ?? '', byCode.get(change.to ?? '')?.name ?? ''];
              if (await save(change, editing.edited ? 'Límites guardados' : `${names[0]} ya puede preguntar a ${names[1]}`, editing.edited && changeOf(editing.edited))) {
                setEditing(null);
                if (wide) setChosen((c) => ({ ...c, permissions: keyOf(change) }));
              }
            }}
          />
        )}
      </Dialog>
    </div>
  );
}
