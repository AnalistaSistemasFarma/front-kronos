'use client';

import { useEffect, useMemo, useState } from 'react';
import { Highlight, Loader, Select, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import { IconChevronRight, IconHistory, IconSearch } from '@tabler/icons-react';
import { searchProcesses, type ProcessOption } from '../../../lib/requests-general/processSearch';
import { agoText, type ProcessPreview, type ProcessSuggestion } from '../../../lib/requests-general/requestMemory';
import { categorySummary, categoryVisual } from '../../../lib/requests-general/categoryVisuals';
import { searchWords } from '../../../lib/requests-general/textSearch';
import css from './requestForm.module.css';

/** Icon of the category in its own color. */
function CategoryBadge({ name, size = 36 }: { name: string; size?: number }) {
  const { icon: Icon, color } = categoryVisual(name);
  return (
    <span className={css.categoryIcon} style={{ width: size, height: size, background: `var(--mantine-color-${color}-light)`, color: `var(--mantine-color-${color}-light-color)` }} aria-hidden>
      <Icon size={Math.round(size * 0.55)} stroke={1.8} />
    </span>
  );
}

/** What a category is for: its processes, with their description when they have one. */
function CategoryDetail({ processes }: { processes: ProcessOption[] }) {
  const shown = processes.slice(0, 8);
  return (
    <div className={css.categoryTip}>
      <b>Aquí puede pedir</b>
      <ul>
        {shown.map((p) => (
          <li key={p.value}>
            {p.name}
            {p.description && <span> · {p.description}</span>}
          </li>
        ))}
      </ul>
      {processes.length > shown.length && <span>y {processes.length - shown.length} más…</span>}
    </div>
  );
}

/** What the process is for and what its form will ask, read when the pointer rests on it. */
function ProcessDetail({ process, describe }: { process: ProcessOption; describe: (process: ProcessOption) => Promise<ProcessPreview> }) {
  const [preview, setPreview] = useState<ProcessPreview | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    describe(process).then(
      (result) => !cancelled && setPreview(result),
      (err) => {
        console.error('[process-detail]', process.value, err);
        if (!cancelled) setFailed(true);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [process, describe]);

  return (
    <div className={css.categoryTip} data-testid='process-detail'>
      <b>{process.name}</b>
      {process.description && <p className={css.tipText}>{process.description}</p>}
      {failed && <p className={css.tipText}>No se pudo cargar qué pide este proceso. Pase el mouse otra vez para reintentar.</p>}
      {!preview && !failed && <Loader size={14} color='currentColor' mt={6} aria-label='Cargando qué pide este proceso' />}
      {preview && (
        <>
          <span className={css.tipLabel}>Documentos</span>
          {preview.documents === null ? (
            <p className={css.tipText}>No se pudieron cargar. Pase el mouse otra vez para reintentar.</p>
          ) : preview.documents.length === 0 ? (
            <p className={css.tipText}>No pide documentos.</p>
          ) : (
            <ul>
              {preview.documents.map((d) => (
                <li key={d.label}>
                  {d.label} <span>· {d.conditional ? 'según lo que elija' : d.required ? 'obligatorio' : 'opcional'}</span>
                </li>
              ))}
            </ul>
          )}
          <p className={css.tipText}>
            <span className={css.tipLabel}>Datos: </span>
            asunto y descripción
            {preview.fields && preview.fields.length > 0 && `, ${preview.fields.slice(0, 5).join(', ')}${preview.fields.length > 5 ? ` y ${preview.fields.length - 5} más` : ''}`}.
            {preview.fields === null && ' Los demás datos no se pudieron cargar.'}
          </p>
          <p className={css.tipText}>
            {preview.uses > 0
              ? `Usted lo ha pedido ${preview.uses === 1 ? '1 vez' : `${preview.uses} veces`}${preview.lastAt ? `, la última ${agoText(preview.lastAt)}` : ''}.`
              : 'Usted aún no lo ha pedido.'}
          </p>
        </>
      )}
      {process.blocked && <p className={css.tipText}>Bloqueado temporalmente.</p>}
    </div>
  );
}

function Option({ process, words = [], showCategory = true, onPick, describe }: { process: ProcessOption; words?: string[]; showCategory?: boolean; onPick: () => void; describe?: (process: ProcessOption) => Promise<ProcessPreview> }) {
  const details = [showCategory && process.category, process.description].filter(Boolean).join(' · ');
  const button = (
    <UnstyledButton className={css.option} onClick={onPick} data-testid='process-option'>
      <Highlight component='b' inherit highlight={words} highlightStyles={{ background: 'none', color: 'var(--phone-accent)' }}>
        {process.name}
      </Highlight>
      {details && <span>{details}</span>}
      {process.blocked && <span className={css.blocked}>Bloqueado temporalmente</span>}
    </UnstyledButton>
  );
  if (!describe) return button;
  // Only with a pointer: on a phone the tap chooses the process. On the right, so the names below stay readable.
  return (
    <Tooltip label={<ProcessDetail process={process} describe={describe} />} position='bottom-end' openDelay={350} multiline maw={380} withinPortal events={{ hover: true, focus: true, touch: false }}>
      {button}
    </Tooltip>
  );
}

/** First step on phones: one search finds the process by any word, and choosing it also sets its category. */
export default function ProcessPicker({
  inputSize,
  companies,
  companyId,
  onCompany,
  processes,
  frequent,
  loading,
  error,
  onRetry,
  category,
  onCategory,
  onPick,
  describe,
}: {
  inputSize: 'sm' | 'md';
  companies: { value: string; label: string }[];
  companyId: string;
  onCompany: (companyId: string) => void;
  /** Processes of the company. */
  processes: ProcessOption[];
  /** What the person asks for the most in this company. */
  frequent: ProcessSuggestion[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  category: string | null;
  onCategory: (categoryId: string) => void;
  onPick: (process: ProcessOption) => void;
  /** What a process asks for, shown when the pointer rests on it. */
  describe?: (process: ProcessOption) => Promise<ProcessPreview>;
}) {
  const [query, setQuery] = useState('');
  const [changingCompany, setChangingCompany] = useState(false);
  const found = useMemo(() => searchProcesses(processes, query), [processes, query]);
  const categories = useMemo(() => {
    const list = new Map<string, { id: string; name: string; processes: ProcessOption[] }>();
    for (const p of processes) {
      const entry = list.get(p.categoryId) ?? { id: p.categoryId, name: p.category, processes: [] };
      entry.processes.push(p);
      list.set(p.categoryId, entry);
    }
    return [...list.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [processes]);
  const company = companies.find((c) => c.value === companyId);

  if (category) {
    return (
      <>
        <h2 className={`${css.question} ${css.categoryHeading}`}>
          <CategoryBadge name={categories.find((c) => c.id === category)?.name ?? ''} />
          {categories.find((c) => c.id === category)?.name}
        </h2>
        {processes
          .filter((p) => p.categoryId === category)
          .map((p) => (
            <Option key={p.value} process={p} showCategory={false} onPick={() => onPick(p)} describe={describe} />
          ))}
      </>
    );
  }

  const searching = query.trim() !== '';
  return (
    <>
      {!company || changingCompany ? (
        <Select
          label='Empresa'
          placeholder='Seleccione la empresa'
          size={inputSize}
          mb='md'
          searchable
          allowDeselect={false}
          data={companies}
          value={companyId || null}
          disabled={loading}
          onChange={(value) => {
            if (!value) return;
            setChangingCompany(false);
            if (value !== companyId) onCompany(value);
          }}
        />
      ) : (
        <div className={css.company}>
          <span>
            <span className={css.muted}>Empresa</span> {company.label}
          </span>
          {companies.length > 1 && (
            <UnstyledButton className={css.link} onClick={() => setChangingCompany(true)} aria-label='Cambiar empresa'>
              Cambiar
            </UnstyledButton>
          )}
        </div>
      )}
      <h2 className={css.question}>¿Qué necesita?</h2>
      <TextInput
        type='search'
        size={inputSize}
        classNames={{ input: css.search }}
        placeholder='Ej. contrato, permiso, compra'
        aria-label='Buscar por actividad, proceso o categoría'
        leftSection={<IconSearch size={20} aria-hidden />}
        leftSectionWidth={44}
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
        disabled={!companyId}
      />
      {error && (
        <div role='alert' className={css.sectionTitle}>
          {error}{' '}
          <UnstyledButton className={css.link} onClick={onRetry}>
            Reintentar
          </UnstyledButton>
        </div>
      )}
      {loading && <Loader size='sm' mt='md' aria-label='Cargando los procesos' />}
      {!loading && !error && companyId && (
        <>
          {searching && found.map((p) => <Option key={p.value} process={p} words={searchWords(query)} onPick={() => onPick(p)} describe={describe} />)}
          {searching && found.length === 0 && (
            <p className={css.sectionTitle} role='status'>
              Nada coincide. Pruebe con otra palabra o elija por categoría.
            </p>
          )}
          {!searching && frequent.length > 0 && (
            <>
              <h3 className={css.sectionTitle}>Las que más usa</h3>
              <div className={css.frequent}>
                {frequent.map((p) => (
                  <UnstyledButton key={p.value} className={css.frequentTile} onClick={() => onPick(p)} data-testid='process-option'>
                    <span className={css.frequentHead}>
                      <CategoryBadge name={p.category} size={28} />
                      <b>{p.name}</b>
                    </span>
                    <span>{p.category}</span>
                    <span className={css.frequentMeta}>
                      <IconHistory size={14} aria-hidden />
                      {p.uses === 1 ? '1 vez' : `${p.uses} veces`}
                      {p.lastAt && ` · la última ${agoText(p.lastAt)}`}
                    </span>
                    {p.blocked && <span className={css.blocked}>Bloqueado temporalmente</span>}
                  </UnstyledButton>
                ))}
              </div>
            </>
          )}
          {(!searching || found.length === 0) && (
            <>
              <h3 className={css.sectionTitle}>{frequent.length > 0 && !searching ? 'O elija por categoría' : 'Elija por categoría'}</h3>
              <div className={css.categories}>
                {categories.map((c) => (
                  <Tooltip key={c.id} label={<CategoryDetail processes={c.processes} />} position='bottom-start' openDelay={350} multiline maw={360} withinPortal events={{ hover: true, focus: true, touch: false }}>
                    <UnstyledButton className={css.category} onClick={() => onCategory(c.id)} data-testid='request-category'>
                      <CategoryBadge name={c.name} />
                      <span className={css.categoryText}>
                        <span className={css.categoryName}>{c.name}</span>
                        <span className={css.categorySummary}>{categorySummary(c.processes.map((p) => p.name))}</span>
                      </span>
                      <span className={css.categoryCount} aria-label={`${c.processes.length} ${c.processes.length === 1 ? 'proceso' : 'procesos'}`}>
                        {c.processes.length}
                      </span>
                      <IconChevronRight size={18} className={css.muted} aria-hidden />
                    </UnstyledButton>
                  </Tooltip>
                ))}
              </div>
              {categories.length === 0 && <p className={css.muted}>Esta empresa no tiene procesos disponibles.</p>}
            </>
          )}
        </>
      )}
    </>
  );
}
