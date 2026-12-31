'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  Button,
  Chip,
  CloseButton,
  Group,
  Loader,
  SegmentedControl,
  SimpleGrid,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { IconCheck, IconSearch } from '@tabler/icons-react';
import { useTheme } from '../providers';
import { FONTS } from '../../lib/theme/fonts';
import { fetchFontFile, FONT_SAMPLE_TEXT, prepareFont, type FontDetails } from '../../lib/theme/fontPaint';
import {
  FONT_LEVELS,
  fontKeyOf,
  nearestLevel,
  parseFontKey,
  type FontCategory,
  type FontLevel,
  type FontRow,
} from '../../lib/theme/fontWeights';
import styles from './fontSection.module.css';

type Catalog = typeof import('../../lib/theme/fontCatalog');
type CategoryFilter = FontCategory | 'all';

const PAGE = 30;
const loadCatalog = () => import('../../lib/theme/fontCatalog');

const levelLabel = (level: FontLevel) => FONT_LEVELS.find((l) => l.value === level)!.label;
const nameOf = (key: string) => {
  const parsed = parseFontKey(key);
  return parsed?.family ?? FONTS.find((f) => f.key === parsed?.base)?.label ?? key;
};

/** What the person needs to know about the font and the weight in use. */
function weightNote(details: FontDetails, wished: FontLevel): string | null {
  const { levels, weights, name } = details;
  if (levels.length === 1) {
    return weights.length === 2 ? 'Esta letra solo tiene normal y negrita.' : 'El grosor de esta letra no se puede cambiar.';
  }
  const used = nearestLevel(levels, wished);
  return used === wished ? null : `${name} no ofrece ${levelLabel(wished)}. Se usa ${levelLabel(used)}.`;
}

/**
 * Font of the interface: the built-in options, the weight, and a search in Google Fonts. The files
 * come from SynerLink (`/api/ui-fonts`). A font is applied only after it has loaded; if it fails,
 * the current one stays.
 */
export default function FontSection({
  savedFont,
  onSave,
}: {
  /** Font of the profile when the page read it. */
  savedFont: string;
  /** False when the server did not keep it. */
  onSave: (key: string) => Promise<boolean>;
}) {
  const { font, setFont } = useTheme();
  const [details, setDetails] = useState<FontDetails | null>(null);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ key: string; step: 'load' | 'save' } | null>(null);
  const choice = useRef(0);
  const lastSaved = useRef<string | null>(null);

  // Levels of the font in use. A failure here only hides the weight control.
  useEffect(() => {
    let active = true;
    prepareFont(font).then(
      (next) => active && setDetails(next),
      () => active && setDetails(null)
    );
    return () => {
      active = false;
    };
  }, [font]);

  const current = parseFontKey(font) ?? { base: 'sistema', family: null, level: 400 as FontLevel };

  const choose = async (key: string) => {
    const turn = ++choice.current;
    setLoadingKey(key);
    setFailure(null);
    try {
      const next = await setFont(key);
      // Null: a later choice replaced this one, and that one reports its own result.
      if (!next) return;
      setLoadingKey(null);
    } catch {
      setLoadingKey((now) => (now === key ? null : now));
      setFailure({ key, step: 'load' });
      return;
    }
    if (await onSave(key)) {
      lastSaved.current = key;
      return;
    }
    // A later choice decides what stays on the page.
    if (turn !== choice.current) return;
    await setFont(lastSaved.current ?? savedFont).catch(() => null);
    if (turn === choice.current) setFailure({ key, step: 'save' });
  };
  const chooseFamily = (base: string) => void choose(fontKeyOf(base, current.level));

  const ready = details?.paint.key === font ? details : null;
  const note = ready && weightNote(ready, current.level);

  return (
    <div>
      <Text fw='var(--fw-strong, 600)' size='sm' mb={4}>
        Fuente de la interfaz
      </Text>
      <Text size='xs' c='dimmed' mb='sm'>
        Cambia la letra de toda la aplicación, también en el chat y en el celular. Se aplica de inmediato y queda
        guardada en su perfil.
      </Text>
      <SimpleGrid cols={{ base: 1, xs: 2 }} spacing='sm'>
        {FONTS.map((f) => {
          const selected = current.base === f.key;
          return (
            <UnstyledButton
              key={f.key}
              className={styles.option}
              onClick={() => chooseFamily(f.key)}
              aria-pressed={selected}
              aria-label={`Fuente ${f.label}`}
              data-font-key={f.key}
            >
              <Group gap={8} wrap='nowrap' mb={2}>
                {selected ? <IconCheck size={14} /> : null}
                <Text size='sm' fw={selected ? 'var(--fw-strong, 600)' : 'max(500, var(--fw-body, 400))'}>
                  {f.label}
                </Text>
              </Group>
              {/* The sample uses the option's own font: the only way to pick one without guessing. */}
              <Text size='sm' style={{ fontFamily: f.stack }}>
                Solicitud #1234 — Aa Bb Cc 0123
              </Text>
              <Text size='xs' c='dimmed' mt={2}>
                {f.hint}
              </Text>
            </UnstyledButton>
          );
        })}
      </SimpleGrid>

      <div className={styles.current}>
        {/* The loading text takes the place of the name: nothing below moves. */}
        <Group gap={8} wrap='nowrap' role='status'>
          {loadingKey && <Loader size={14} />}
          <Text size='sm'>
            <Text span c='dimmed' size='sm'>
              {loadingKey ? 'Cargando ' : 'Letra actual '}
            </Text>
            <Text span size='sm' fw='var(--fw-strong, 600)'>
              {nameOf(loadingKey ?? font)}
            </Text>
          </Text>
        </Group>
        {font !== 'sistema' && (
          <Button variant='default' size='xs' className={styles.touch} onClick={() => void choose('sistema')}>
            Volver a la original
          </Button>
        )}
      </div>

      {ready && ready.levels.length > 1 && (
        <div className={styles.weight}>
          <Text size='sm' id='font-weight-label'>
            Grosor
          </Text>
          <SegmentedControl
            aria-labelledby='font-weight-label'
            className={styles.levels}
            value={String(nearestLevel(ready.levels, current.level))}
            onChange={(value) => void choose(fontKeyOf(current.base, Number(value) as FontLevel))}
            data={FONT_LEVELS.filter((l) => ready.levels.includes(l.value)).map((l) => ({
              value: String(l.value),
              label: <span style={{ fontWeight: l.value }}>{l.label}</span>,
            }))}
          />
        </div>
      )}
      <div role='status'>
        {note && <Note text={note} />}
        {ready?.decorative && <Note text='Esta letra es decorativa. Puede cansar en textos largos.' />}
        {ready && !ready.paint.equalDigits && (
          <Note text='Los números de esta letra tienen anchos distintos. Los valores en dinero conservan la letra original para que las columnas queden alineadas.' />
        )}
      </div>
      {failure && (
        <Retry
          text={`No se pudo ${failure.step === 'load' ? 'cargar' : 'guardar'} ${nameOf(failure.key)}. Se conserva la letra anterior.`}
          onRetry={() => void choose(failure.key)}
        />
      )}

      <GoogleFontSearch family={current.family} onChoose={(family) => chooseFamily(`google:${family}`)} />
    </div>
  );
}

function Note({ text }: { text: string }) {
  return (
    <Text size='xs' c='dimmed' mt='xs'>
      {text}
    </Text>
  );
}

function Retry({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <Group gap='sm' mt='xs' role='alert'>
      <Text size='sm' className={styles.message}>
        {text}
      </Text>
      <Button variant='default' size='xs' className={styles.touch} onClick={onRetry}>
        Intentar de nuevo
      </Button>
    </Group>
  );
}

function GoogleFontSearch({ family, onChoose }: { family: string | null; onChoose: (family: string) => void }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');

  const load = () => {
    setFailed(false);
    loadCatalog().then(setCatalog, () => setFailed(true));
  };
  useEffect(() => {
    let active = true;
    loadCatalog().then(
      (module) => active && setCatalog(module),
      () => active && setFailed(true)
    );
    return () => {
      active = false;
    };
  }, []);

  const rows = catalog?.searchGoogleFonts(text, category) ?? [];
  const clear = () => {
    setText('');
    setCategory('all');
  };

  return (
    <div className={styles.search}>
      <Text fw='var(--fw-strong, 600)' size='sm' mb={4}>
        Más letras de Google Fonts
      </Text>
      <Text size='xs' c='dimmed' mb='sm'>
        Todas tienen tildes, ñ y negrita. Toque una para aplicarla.
      </Text>
      <TextInput
        classNames={{ input: styles.input }}
        aria-label='Buscar letra'
        placeholder='Escriba el nombre, por ejemplo Montserrat'
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
        leftSection={<IconSearch size={16} />}
        rightSection={text ? <CloseButton size='sm' aria-label='Borrar búsqueda' onClick={() => setText('')} /> : null}
        autoComplete='off'
        spellCheck={false}
      />
      <Chip.Group value={category} onChange={(value) => setCategory(value as CategoryFilter)}>
        <div className={styles.filters} role='radiogroup' aria-label='Tipo de letra'>
          <Chip value='all' size='xs' classNames={{ label: styles.chip }}>
            Todas
          </Chip>
          {catalog &&
            Object.entries(catalog.CATEGORY_LABELS).map(([value, label]) => (
              <Chip key={value} value={value} size='xs' classNames={{ label: styles.chip }}>
                {label}
              </Chip>
            ))}
        </div>
      </Chip.Group>

      {failed && <Retry text='No se pudo cargar la lista de letras.' onRetry={load} />}
      {!catalog && !failed && (
        <Text size='sm' c='dimmed' mt='sm'>
          Cargando…
        </Text>
      )}
      {catalog && rows.length === 0 && (
        <Group gap='sm' mt='sm'>
          <Text size='sm' className={styles.message}>
            No hay letras con ese nombre. Solo se muestran letras con tildes, ñ y negrita.
          </Text>
          <Button variant='default' size='xs' className={styles.touch} onClick={clear}>
            Ver todas
          </Button>
        </Group>
      )}
      {catalog && rows.length > 0 && (
        <>
          <Text size='xs' c='dimmed' my={6} role='status'>
            {rows.length === 1 ? '1 letra' : `${rows.length} letras`}
          </Text>
          {/* A new search starts again from the first page and the top. */}
          <FontList
            key={`${category}/${text}`}
            rows={rows}
            labels={catalog.CATEGORY_LABELS}
            family={family}
            onChoose={onChoose}
          />
        </>
      )}
    </div>
  );
}

function FontList({
  rows,
  labels,
  family,
  onChoose,
}: {
  rows: FontRow[];
  labels: Catalog['CATEGORY_LABELS'];
  family: string | null;
  onChoose: (family: string) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(PAGE);
  const [focused, setFocused] = useState(0);
  const [samples, setSamples] = useState({ attempt: 0, loaded: false, failed: false });
  const more = count < rows.length;

  useEffect(() => {
    const end = endRef.current;
    if (!end) return;
    const observer = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && setCount((c) => c + PAGE),
      { root: listRef.current, rootMargin: '300px' }
    );
    observer.observe(end);
    return () => observer.disconnect();
  }, [count, more]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = Math.min(count, rows.length) - 1;
    const target = { ArrowDown: focused + 1, ArrowUp: focused - 1, Home: 0, End: last }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const next = Math.min(last, Math.max(0, target));
    setFocused(next);
    listRef.current?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
  };

  return (
    <>
      {samples.failed && !samples.loaded && (
        <Retry
          text='No hay conexión con el servicio de letras. Su letra actual no cambia.'
          onRetry={() => setSamples((s) => ({ attempt: s.attempt + 1, loaded: false, failed: false }))}
        />
      )}
      <div ref={listRef} className={styles.list} role='group' aria-label='Letras encontradas' onKeyDown={onKeyDown}>
        {rows.slice(0, count).map((row, index) => (
          <UnstyledButton
            key={row[0]}
            className={styles.row}
            aria-pressed={row[0] === family}
            aria-label={`${row[0]}, ${labels[row[1]]}`}
            tabIndex={index === focused ? 0 : -1}
            onFocus={() => setFocused(index)}
            onClick={() => onChoose(row[0])}
          >
            <span className={styles.name}>
              {row[0] === family && <IconCheck size={14} aria-hidden />}
              {row[0]}
            </span>
            <span className={styles.category}>{labels[row[1]]}</span>
            <Sample
              key={samples.attempt}
              family={row[0]}
              onResult={(ok) => setSamples((s) => (ok ? { ...s, loaded: true } : { ...s, failed: true }))}
            />
          </UnstyledButton>
        ))}
        {more && (
          <div ref={endRef} className={styles.more}>
            Cargando más…
          </div>
        )}
      </div>
    </>
  );
}

/** Small files (only the letters of the sample) that stay for the whole visit. */
const sampleFonts = new Map<string, Promise<unknown>>();
function loadSample(family: string): Promise<unknown> {
  const known = sampleFonts.get(family);
  if (known) return known;
  const loading = fetchFontFile(family, 'sample')
    .then((file) => new FontFace(`sample ${family}`, file).load())
    .then((face) => document.fonts.add(face));
  sampleFonts.set(family, loading);
  loading.catch(() => sampleFonts.delete(family));
  return loading;
}

function Sample({ family, onResult }: { family: string; onResult: (ok: boolean) => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const report = useRef(onResult);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let active = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        loadSample(family).then(
          () => {
            if (!active) return;
            setReady(true);
            report.current(true);
          },
          () => active && report.current(false)
        );
      },
      { rootMargin: '200px' }
    );
    observer.observe(element);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [family]);

  return (
    <span
      ref={ref}
      className={styles.sample}
      data-waiting={ready ? undefined : 'true'}
      style={ready ? { fontFamily: `"sample ${family}", var(--font-sans)` } : undefined}
    >
      {FONT_SAMPLE_TEXT}
    </span>
  );
}
