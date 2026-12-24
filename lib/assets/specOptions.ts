export type SpecFieldKey = 'processor' | 'ram' | 'storage';

export interface SpecOptionItem {
  id: number;
  fieldKey: SpecFieldKey;
  label: string;
  displayOrder: number;
}

export interface SpecOptionsByField {
  processor: SpecOptionItem[];
  ram: SpecOptionItem[];
  storage: SpecOptionItem[];
}

export const SPEC_FIELD_KEYS: readonly SpecFieldKey[] = ['processor', 'ram', 'storage'] as const;

export const DEFAULT_SPEC_LABELS: Record<SpecFieldKey, readonly string[]> = {
  processor: [
    'INTEL CORE I3',
    'INTEL CORE I5',
    'INTEL I5 5TA (MENOR)',
    'INTEL I5 6TA',
    'INTEL I5 7MA',
    'INTEL I5 8VA',
    'INTEL I5 9VA',
    'INTEL I5 10MA',
    'INTEL I5 11VA',
    'INTEL I5 12VA',
    'INTEL ULTRA I5',
    'INTEL ULTRA I5 2DA',
    'INTEL CORE I7',
    'INTEL I7 5TA (MENOR)',
    'INTEL I7 6TA',
    'INTEL I7 7MA',
    'INTEL I7 8VA',
    'INTEL I7 9VA',
    'INTEL I7 10MA',
    'INTEL I7 11VA',
    'INTEL I7 12VA',
    'INTEL I7 13VA',
    'INTEL ULTRA I7',
    'INTEL ULTRA I7 2DA',
    'AMD RYZEN 3',
    'AMD RYZEN 5',
    'AMD RYZEN 7',
    'APPLE MAC OS',
    'INTEL XEON SILVER',
    'NO APLICA',
  ],
  ram: [
    '4 GB',
    '8 GB',
    '10 GB',
    '12 GB',
    '16 GB',
    '24 GB',
    '32 GB',
    '64 GB',
    '96 GB',
    'NO APLICA',
  ],
  storage: [
    '32 GB',
    '64 GB',
    '128 GB',
    'SSD 256 GB',
    'SSD 500 GB',
    'SSD 1 TB',
    'HDD 500 GB',
    'HDD 1 TB',
    'NO APLICA',
  ],
};

export function buildDefaultSpecOptions(): SpecOptionsByField {
  const mapField = (fieldKey: SpecFieldKey): SpecOptionItem[] =>
    DEFAULT_SPEC_LABELS[fieldKey].map((label, idx) => ({
      id: -(idx + 1),
      fieldKey,
      label,
      displayOrder: idx,
    }));

  return {
    processor: mapField('processor'),
    ram: mapField('ram'),
    storage: mapField('storage'),
  };
}

export function isValidSpecFieldKey(value: unknown): value is SpecFieldKey {
  return value === 'processor' || value === 'ram' || value === 'storage';
}

export function normalizeSpecLabel(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

export function toSelectData(items: SpecOptionItem[], currentValue?: string | null) {
  const seen = new Set<string>();
  const options: { value: string; label: string }[] = [];
  for (const item of items) {
    if (!seen.has(item.label)) {
      seen.add(item.label);
      options.push({ value: item.label, label: item.label });
    }
  }
  const trimmed = (currentValue ?? '').trim();
  if (trimmed && !seen.has(trimmed)) {
    options.unshift({ value: trimmed, label: trimmed });
  }
  return options;
}
