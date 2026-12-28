'use client';

import { useMemo, useState } from 'react';
import { Highlight, Loader, Select, TextInput, UnstyledButton } from '@mantine/core';
import { IconChevronRight, IconSearch } from '@tabler/icons-react';
import { searchProcesses, type ProcessOption } from '../../../lib/requests-general/processSearch';
import { searchWords } from '../../../lib/requests-general/textSearch';
import css from './requestForm.module.css';

function Option({ process, words = [], showCategory = true, onPick }: { process: ProcessOption; words?: string[]; showCategory?: boolean; onPick: () => void }) {
  const details = [showCategory && process.category, process.description].filter(Boolean).join(' · ');
  return (
    <UnstyledButton className={css.option} onClick={onPick} data-testid='process-option'>
      <Highlight component='b' inherit highlight={words} highlightStyles={{ background: 'none', color: 'var(--phone-accent)' }}>
        {process.name}
      </Highlight>
      {details && <span>{details}</span>}
      {process.blocked && <span className={css.blocked}>Bloqueado temporalmente</span>}
    </UnstyledButton>
  );
}

/** First step on phones: one search finds the process by any word, and choosing it also sets its category. */
export default function ProcessPicker({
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
}: {
  companies: { value: string; label: string }[];
  companyId: string;
  onCompany: (companyId: string) => void;
  /** Processes of the company. */
  processes: ProcessOption[];
  frequent: ProcessOption[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  category: string | null;
  onCategory: (categoryId: string) => void;
  onPick: (process: ProcessOption) => void;
}) {
  const [query, setQuery] = useState('');
  const [changingCompany, setChangingCompany] = useState(false);
  const found = useMemo(() => searchProcesses(processes, query), [processes, query]);
  const categories = useMemo(() => {
    const list = new Map<string, { id: string; name: string; count: number }>();
    for (const p of processes) list.set(p.categoryId, { id: p.categoryId, name: p.category, count: (list.get(p.categoryId)?.count ?? 0) + 1 });
    return [...list.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [processes]);
  const company = companies.find((c) => c.value === companyId);

  if (category) {
    return (
      <>
        <h2 className={css.question}>{categories.find((c) => c.id === category)?.name}</h2>
        {processes
          .filter((p) => p.categoryId === category)
          .map((p) => (
            <Option key={p.value} process={p} showCategory={false} onPick={() => onPick(p)} />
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
          size='md'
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
          {searching && found.map((p) => <Option key={p.value} process={p} words={searchWords(query)} onPick={() => onPick(p)} />)}
          {searching && found.length === 0 && (
            <p className={css.sectionTitle} role='status'>
              Nada coincide. Pruebe con otra palabra o elija por categoría.
            </p>
          )}
          {!searching && frequent.length > 0 && (
            <>
              <h3 className={css.sectionTitle}>Las que más usa</h3>
              {frequent.map((p) => (
                <Option key={p.value} process={{ ...p, description: undefined }} onPick={() => onPick(p)} />
              ))}
            </>
          )}
          {(!searching || found.length === 0) && (
            <>
              <h3 className={css.sectionTitle}>{frequent.length > 0 && !searching ? 'O elija por categoría' : 'Elija por categoría'}</h3>
              {categories.map((c) => (
                <UnstyledButton key={c.id} className={css.category} onClick={() => onCategory(c.id)}>
                  <span>{c.name}</span>
                  <span className={css.muted}>{c.count}</span>
                  <IconChevronRight size={18} className={css.muted} aria-hidden />
                </UnstyledButton>
              ))}
              {categories.length === 0 && <p className={css.muted}>Esta empresa no tiene procesos disponibles.</p>}
            </>
          )}
        </>
      )}
    </>
  );
}
