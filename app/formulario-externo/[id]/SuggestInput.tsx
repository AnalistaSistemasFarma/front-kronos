'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './externalForm.module.css';

export interface SuggestOption<T = unknown> {
  key: string;
  label: string;
  sub?: string;
  data: T;
}

/**
 * Text input with suggestions while typing (accessible combobox). Free text is always allowed:
 * picking a suggestion only fills the answer faster. `load` runs debounced from `minChars`.
 */
export function SuggestInput<T>({
  id,
  value,
  onChange,
  onPick,
  load,
  minChars = 3,
  placeholder,
  invalid,
  disabled,
  maxLength,
}: {
  id: string;
  value: string;
  onChange: (text: string) => void;
  onPick: (option: SuggestOption<T>) => void;
  load: (query: string) => Promise<SuggestOption<T>[]>;
  minChars?: number;
  placeholder?: string;
  invalid?: boolean;
  disabled?: boolean;
  maxLength?: number;
}) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<SuggestOption<T>[]>([]);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const typed = useRef(false);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    if (!typed.current) return;
    const q = value.trim();
    if (q.length < minChars) {
      setOptions([]);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const list = await loadRef.current(q);
        if (!alive) return;
        setOptions(list);
        setFailed(false);
        setActive(list.length ? 0 : -1);
      } catch {
        if (alive) {
          setOptions([]);
          setFailed(true);
        }
      } finally {
        if (alive) setLoading(false);
      }
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [value, minChars]);

  const pick = (o: SuggestOption<T>) => {
    typed.current = false;
    setOpen(false);
    setOptions([]);
    onPick(o);
  };

  const listId = `${id}-list`;
  const showList = open && value.trim().length >= minChars;

  return (
    <div className={styles.suggestWrap}>
      <input
        id={id}
        className={`${styles.control} ${invalid ? styles.invalid : ''}`}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        disabled={disabled}
        maxLength={maxLength}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          typed.current = true;
          setOpen(true);
          onChange(e.currentTarget.value);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!showList || options.length === 0) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => (a + 1) % options.length);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => (a <= 0 ? options.length - 1 : a - 1));
          } else if (e.key === 'Enter' && active >= 0) {
            e.preventDefault();
            pick(options[active]);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {showList ? (
        <ul id={listId} role="listbox" className={styles.suggestList}>
          {loading && options.length === 0 ? <li className={styles.suggestInfo}>Buscando…</li> : null}
          {!loading && failed ? (
            <li className={styles.suggestInfo}>No se pudo buscar. Puede escribirlo a mano.</li>
          ) : null}
          {!loading && !failed && options.length === 0 ? (
            <li className={styles.suggestInfo}>Sin coincidencias. Puede escribirlo a mano.</li>
          ) : null}
          {options.map((o, i) => (
            <li
              key={o.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`${styles.suggestItem} ${i === active ? styles.suggestActive : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span>{o.label}</span>
              {o.sub ? <span className={styles.suggestSub}>{o.sub}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
