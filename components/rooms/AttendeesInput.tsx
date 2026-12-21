'use client';

import React, { useEffect, useRef, useState } from 'react';
import { TagsInput, Text } from '@mantine/core';

const EMAIL_RE = /^[^\s@,;<>"']{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,}$/i;

interface Person {
  name: string;
  email: string;
}

interface Props {
  value: string[];
  onChange: (emails: string[]) => void;
}

/**
 * Invitee field: type to search the SynerLink directory and pick people, or
 * write any email and press Enter / comma. Each email becomes a pill. UI in Spanish.
 */
export default function AttendeesInput({ value, onChange }: Props) {
  const [search, setSearch] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [error, setError] = useState<string | null>(null);
  const names = useRef(new Map<string, string>());

  useEffect(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/rooms/directory?q=${encodeURIComponent(search.trim())}`, {
          signal: ctrl.signal,
          cache: 'no-store',
        });
        if (!res.ok) return;
        const json = (await res.json()) as { people?: Person[] };
        for (const p of json.people ?? []) names.current.set(p.email, p.name);
        setPeople(json.people ?? []);
      } catch {
        /* cancelled or offline: keep the previous suggestions */
      }
    }, search.trim() ? 200 : 0);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [search]);

  const change = (next: string[]) => {
    const valid: string[] = [];
    const invalid: string[] = [];
    for (const raw of next) {
      const email = raw.trim().toLowerCase();
      if (!email) continue;
      if (EMAIL_RE.test(email)) {
        if (!valid.includes(email)) valid.push(email);
      } else invalid.push(raw.trim());
    }
    onChange(valid);
    setError(invalid.length ? `No es un correo válido: ${invalid.slice(0, 3).join(', ')}` : null);
  };

  const data = people.filter((p) => !value.includes(p.email)).map((p) => ({ value: p.email, label: p.email }));

  return (
    <div>
      <TagsInput
        label="Invitados"
        description="Escriba un nombre o correo y elíjalo de la lista, o escriba cualquier correo y presione Enter."
        placeholder={value.length ? '' : 'Buscar persona o escribir correo'}
        value={value}
        onChange={change}
        searchValue={search}
        onSearchChange={setSearch}
        data={data}
        filter={({ options }) => options}
        splitChars={[',', ';', ' ']}
        acceptValueOnBlur
        clearable
        maxDropdownHeight={260}
        comboboxProps={{ withinPortal: true, zIndex: 400 }}
        renderOption={({ option }) => {
          const name = names.current.get(option.value);
          return (
            <div style={{ minWidth: 0 }}>
              <Text size="sm" truncate>
                {name && name !== option.value ? name : option.value}
              </Text>
              {name && name !== option.value && (
                <Text size="xs" c="dimmed" truncate>
                  {option.value}
                </Text>
              )}
            </div>
          );
        }}
        styles={{ pill: { textTransform: 'none' } }}
      />
      {error && (
        <Text size="xs" c="red.7" mt={4}>
          {error}
        </Text>
      )}
    </div>
  );
}
