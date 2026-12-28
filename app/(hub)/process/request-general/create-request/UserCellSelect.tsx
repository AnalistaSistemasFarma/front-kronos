'use client';

import { useEffect, useState } from 'react';
import { Select } from '@mantine/core';

/**
 * «Persona» cell of a table field (2026-11-26; Calidad OLP: the audit team is chosen from everyone in the company).
 * Lists the active SynerLink users; stores «Name · email» so it reads the same everywhere.
 */
let cache: Promise<{ value: string; label: string }[]> | null = null;
function loadUserOptions() {
  cache ??= fetch('/api/requests-general/users-emails', { cache: 'no-store' })
    .then((r) => r.json())
    .then((d: { users?: { name: string | null; email: string | null }[] }) =>
      (d.users ?? [])
        .filter((u) => u.email)
        .map((u) => {
          const v = `${u.name?.trim() || u.email} · ${u.email}`;
          return { value: v, label: v };
        })
    )
    .catch(() => {
      cache = null;
      return [];
    });
  return cache;
}

export default function UserCellSelect({ value, onChange, size = 'xs', ariaLabel }: { value: string | null; onChange: (v: string | null) => void; size?: 'xs' | 'md'; ariaLabel?: string }) {
  const [data, setData] = useState<{ value: string; label: string }[]>(value ? [{ value, label: value }] : []);
  useEffect(() => {
    void loadUserOptions().then((list) => setData(value && !list.some((x) => x.value === value) ? [{ value, label: value }, ...list] : list));
  }, [value]);
  return (
    <Select
      size={size}
      aria-label={ariaLabel}
      placeholder='Busque la persona'
      data={data}
      value={value}
      onChange={onChange}
      searchable
      clearable
      limit={50}
      nothingFoundMessage='Sin coincidencias'
      comboboxProps={{ withinPortal: true }}
      data-testid='tabla-celda-persona'
    />
  );
}
