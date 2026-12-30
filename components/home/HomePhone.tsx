'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Skeleton, UnstyledButton } from '@mantine/core';
import { IconChevronRight, IconCircleCheck } from '@tabler/icons-react';
import PhoneGroup from '../ui/phone/PhoneGroup';
import PhoneScreenHeader from '../ui/phone/PhoneScreenHeader';
import phoneCss from '../ui/phone/phoneScreen.module.css';
import { highlight, isSmallHome, mostUsed, searchAccesses, type HomeModule } from '../../lib/home/homeAccesses';
import { headerIconForProcess, uniqueSubprocessIcons, type TablerIcon } from '../../lib/process/processVisuals';
import { loadPendingTraining, setPendingTrainingShownInPage, usePendingTraining } from '../../lib/formacion/pendingStore';
import { usePendingCounts } from './usePendingCounts';
import css from './homePhone.module.css';

function RowBody({ lead, title, detail }: { lead: ReactNode; title: ReactNode; detail?: ReactNode }) {
  return (
    <>
      <span className={css.lead}>{lead}</span>
      <span className={phoneCss.main}>
        <span className={phoneCss.name}>{title}</span>
        {detail && <span className={phoneCss.sub}>{detail}</span>}
      </span>
      <IconChevronRight size={18} stroke={1.8} className={css.arrow} aria-hidden />
    </>
  );
}

/** «Le toca a usted»: the number, what it is and the page that shows exactly those. */
function PendingSection({ enabled, hidden }: { enabled: boolean; /** While searching: it stays mounted, so it does not ask again. */ hidden: boolean }) {
  const { status, counts, retry } = usePendingCounts(enabled);
  const training = usePendingTraining();
  // «Nada pendiente» waits for the courses too, so it does not show and then change.
  const [trainingChecked, setTrainingChecked] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void loadPendingTraining().then(() => {
      if (!cancelled) setTrainingChecked(true);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const courses = training.total ?? 0;
  // The header icon steps aside only while the number is here.
  const coursesShown = enabled && status !== 'loading' && courses > 0;
  useEffect(() => {
    setPendingTrainingShownInPage(coursesShown);
    return () => setPendingTrainingShownInPage(false);
  }, [coursesShown]);

  const rows: { key: string; n: number; title: string; detail: string; href: string }[] = [];
  if (counts && counts.authorizations > 0) {
    rows.push({
      key: 'authorizations',
      n: counts.authorizations,
      title: counts.authorizations === 1 ? 'Autorización' : 'Autorizaciones',
      detail: counts.authorizations === 1 ? 'Espera su decisión' : 'Esperan su decisión',
      href: '/process/authorization?pending=1',
    });
  }
  if (counts && counts.tasks > 0) {
    rows.push({
      key: 'tasks',
      n: counts.tasks,
      title: counts.tasks === 1 ? 'Tarea asignada' : 'Tareas asignadas',
      detail: 'De solicitudes en curso',
      href: '/process/request-general/assigned-requests?type=tasks&pending=1',
    });
  }
  if (coursesShown) {
    rows.push({
      key: 'courses',
      n: courses,
      title: courses === 1 ? 'Curso por ver' : 'Cursos por ver',
      detail: 'Formación',
      href: `/process/formacion?vista=estudiante${courses === 1 && training.items[0] ? `&curso=${training.items[0].courseId}` : ''}`,
    });
  }

  return (
    <section className={css.section} hidden={hidden} data-testid='home-pending'>
      <h2 className={phoneCss.groupTitle}>Pendiente para usted</h2>
      <div className={css.block}>
      {(status === 'loading' || (status === 'ready' && rows.length === 0 && !trainingChecked)) && (
        <div className={css.line} role='status' aria-label='Revisando lo pendiente'>
          <Skeleton height={22} width={28} radius='sm' className={css.leadSkeleton} />
          <Skeleton height={16} width='55%' radius='sm' />
        </div>
      )}
      {rows.map((r) => (
        <Link key={r.key} href={r.href} prefetch={false} className={`${phoneCss.row} ${css.pendingRow}`} data-testid={`home-pending-${r.key}`}>
          <RowBody lead={<b className={css.number}>{r.n > 999 ? '999+' : r.n}</b>} title={r.title} detail={r.detail} />
        </Link>
      ))}
      {status === 'error' && (
        <div className={css.line} role='alert'>
          <span className={css.lineText}>No se pudo revisar lo pendiente.</span>
          <UnstyledButton className={phoneCss.textButton} onClick={retry}>
            Reintentar
          </UnstyledButton>
        </div>
      )}
      {status === 'ready' && rows.length === 0 && trainingChecked && (
        <div className={css.line}>
          <span className={css.lead}>
            <IconCircleCheck size={26} stroke={1.8} aria-hidden />
          </span>
          <span className={css.quiet}>Nada pendiente por ahora</span>
        </div>
      )}
      </div>
    </section>
  );
}

/**
 * Home page on phones (2026-12-28, design chosen by the product owner): what waits for the person, the
 * accesses they use most and every module, closed. With two or three modules everything is open.
 */
export default function HomePhone<M extends HomeModule>({
  firstName,
  modules,
  loading,
  error,
  onRetry,
  active,
  scoreOf,
  onOpen,
}: {
  firstName: string;
  /** Visible modules in alphabetical order, with their accesses. */
  modules: M[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  /** The home page is what the person sees (the hub keeps it mounted behind the dashboard). */
  active: boolean;
  scoreOf: (idSubprocess: number) => number | undefined;
  onOpen: (access: M['subprocesses'][number], module: M) => void;
}) {
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const searching = query.trim() !== '';
  const small = isSmallHome(modules);
  const painted = !loading || modules.length > 0;

  const accessRow = (module: M, access: M['subprocesses'][number], Icon: TablerIcon, detail?: string) => {
    const parts = searching ? highlight(access.subprocess, query) : null;
    return (
      <UnstyledButton key={access.id_subprocess} className={`${phoneCss.row} ${css.access}`} onClick={() => onOpen(access, module)} data-testid='home-access'>
        <RowBody
          lead={<Icon size={24} stroke={1.7} />}
          title={
            parts ? (
              <>
                {parts[0]}
                <mark className={css.hit}>{parts[1]}</mark>
                {parts[2]}
              </>
            ) : (
              access.subprocess
            )
          }
          detail={detail}
        />
      </UnstyledButton>
    );
  };
  /** «Accesos rápidos» are square tiles, so they do not look like the list of modules below (2026-12-30). */
  const accessTile = (module: M, access: M['subprocesses'][number], Icon: TablerIcon) => (
    <UnstyledButton key={access.id_subprocess} className={css.tile} onClick={() => onOpen(access, module)} data-testid='home-access'>
      <span className={css.tileIcon}>
        <Icon size={22} stroke={1.7} />
      </span>
      <span className={css.tileName}>{access.subprocess}</span>
      <span className={css.tileModule}>{module.process}</span>
    </UnstyledButton>
  );
  // Same icon for an access wherever it appears: they are chosen per module, by id.
  const iconsOf = (module: M) => {
    const byId = [...module.subprocesses].sort((a, b) => a.id_subprocess - b.id_subprocess);
    const icons = uniqueSubprocessIcons(byId.map((s) => s.subprocess));
    return new Map(byId.map((s, i) => [s.id_subprocess, icons[i]]));
  };
  const rowsOf = (list: { module: M; access: M['subprocesses'][number] }[]) =>
    list.map(({ module, access }) => accessRow(module, access, iconsOf(module).get(access.id_subprocess)!, module.process));

  const hits = searching ? searchAccesses(modules, query) : [];
  const frequent = small ? [] : mostUsed(modules, scoreOf);

  return (
    <div className={`${phoneCss.agenda} ${css.page}`} data-testid='home-phone'>
      <PhoneScreenHeader
        title={firstName ? `Hola, ${firstName}` : 'Inicio'}
        testId='home'
        search={query}
        onSearch={small ? undefined : setQuery}
        searchPlaceholder='Buscar un módulo o acceso'
        searchLabel='Buscar un módulo o acceso'
      />

      <PendingSection enabled={active && painted} hidden={searching} />

      {searching ? (
        <div data-testid='home-results'>
          {rowsOf(hits)}
          {hits.length === 0 && (
            <div className={phoneCss.empty}>
              <p>Nada coincide con su búsqueda</p>
              <UnstyledButton className={phoneCss.textButton} onClick={() => setQuery('')}>
                Limpiar
              </UnstyledButton>
            </div>
          )}
        </div>
      ) : (
        <>
          {frequent.length > 0 && (
            <section className={css.section} data-testid='home-most-used'>
              <h2 className={phoneCss.groupTitle}>Accesos rápidos</h2>
              <div className={css.tiles}>{frequent.map(({ module, access }) => accessTile(module, access, iconsOf(module).get(access.id_subprocess)!))}</div>
            </section>
          )}

          {error && (
            <div className={css.line} role='alert'>
              <span className={css.lineText}>No se pudieron cargar sus módulos.</span>
              <UnstyledButton className={phoneCss.textButton} onClick={onRetry}>
                Reintentar
              </UnstyledButton>
            </div>
          )}

          {!painted && (
            <div className={css.section} role='status' aria-label='Cargando sus módulos'>
              {[70, 55, 62, 48].map((width) => (
                <div key={width} className={css.line}>
                  <Skeleton height={16} width={`${width}%`} radius='sm' />
                </div>
              ))}
            </div>
          )}

          {painted && !error && modules.length === 0 && (
            <div className={phoneCss.empty}>
              <p>Aún no tiene módulos</p>
              <span className={css.quiet}>Cuando le asignen uno, aparecerá aquí.</span>
            </div>
          )}

          {modules.length > 0 && (
            <section className={css.section} data-testid='home-modules'>
              {!small && (
                <h2 className={phoneCss.groupTitle}>
                  Todos los módulos <span className={phoneCss.count}>{modules.length}</span>
                </h2>
              )}
              <div className={`${css.block} ${css.modules}`}>
                {modules.map((module) => {
                  const icons = iconsOf(module);
                  const open = small || openId === module.id_process;
                  const ModuleIcon = headerIconForProcess(module.process);
                  const n = module.subprocesses.length;
                  return (
                    <PhoneGroup
                      key={module.id_process}
                      title={module.process}
                      icon={
                        <span className={css.moduleIcon} aria-hidden>
                          <ModuleIcon size={18} stroke={1.8} />
                        </span>
                      }
                      count={small ? undefined : `${n} ${n === 1 ? 'acceso' : 'accesos'}`}
                      open={open}
                      onToggle={small ? undefined : () => setOpenId(open ? null : module.id_process)}
                      testId='home-module'
                    >
                      {module.subprocesses.map((access) => accessRow(module, access, icons.get(access.id_subprocess)!))}
                    </PhoneGroup>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
