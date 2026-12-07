'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ColorPicker,
  ColorSwatch,
  Group,
  Popover,
  SimpleGrid,
  Switch,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
  rem,
} from '@mantine/core';
import { IconCheck, IconColorPicker } from '@tabler/icons-react';
import { normalizeHex } from '../../lib/theme/colorMath';
import { contrastRatio } from '../../lib/theme/contrast';
import { appearanceFromColors, parseCustomPalette, toCustomPaletteKey } from '../../lib/theme/customPalette';
import { PALETTES, type PaletteVars } from '../../lib/theme/palettes';
import { findDuoPalette } from '../../lib/theme/duoPalettes';

interface CustomColorPickerProps {
  palette: string;
  onSelect: (key: string) => void;
  onPreview: (key: string) => void;
}

/** Ready-made free themes (background color + button color), to start from something nice. */
const IDEAS: { label: string; primary: string; secondary: string | null }[] = [
  { label: 'Negro y azul', primary: '#111111', secondary: '#1c7ed6' },
  { label: 'Grafito y dorado', primary: '#2b2b2b', secondary: '#b8860b' },
  { label: 'Vino y rosa', primary: '#7a1f3d', secondary: '#d6336c' },
  { label: 'Esmeralda y menta', primary: '#047857', secondary: '#0ca678' },
  { label: 'Medianoche y cian', primary: '#3b5bdb', secondary: '#1098ad' },
  { label: 'Terracota y oliva', primary: '#b4532a', secondary: '#5c7a29' },
];

function startingColors(palette: string): { primary: string; secondary: string | null } {
  const custom = parseCustomPalette(palette);
  if (custom) return custom;
  const duo = findDuoPalette(palette);
  if (duo) return { primary: duo.accent, secondary: null };
  const preset = PALETTES.find((p) => p.key === palette);
  return { primary: preset?.swatch ?? '#2563eb', secondary: null };
}

/** One color: swatch button that opens the picker + hex field. */
function ColorField({
  label,
  hint,
  value,
  onChange,
  onChangeEnd,
}: {
  label: string;
  hint: string;
  value: string;
  onChange: (hex: string) => void;
  onChangeEnd: (hex: string) => void;
}) {
  const [opened, setOpened] = useState(false);
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  return (
    <Popover opened={opened} onChange={setOpened} position='bottom-start' withArrow shadow='md' radius='md' withinPortal>
      <Popover.Target>
        <UnstyledButton
          type='button'
          onClick={() => setOpened((o) => !o)}
          aria-expanded={opened}
          aria-haspopup='dialog'
          aria-label={`${label}: ${value}`}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: rem(10),
            padding: rem(8),
            borderRadius: 'var(--mantine-radius-md)',
            border: '1px solid var(--app-border, var(--mantine-color-default-border))',
            width: '100%',
          }}
        >
          <ColorSwatch color={value} size={28} withShadow={false} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <Text size='sm' fw={600}>
              {label}
            </Text>
            <Text size='xs' c='dimmed'>
              {hint}
            </Text>
          </div>
          <Text size='xs' c='dimmed' ff='monospace'>
            {value}
          </Text>
          <IconColorPicker size={16} />
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown p='sm'>
        <ColorPicker
          format='hex'
          value={value}
          onChange={onChange}
          onChangeEnd={onChangeEnd}
          saturationLabel='Saturación y luminosidad'
          hueLabel='Matiz'
          size='sm'
        />
        <TextInput
          label='Hex'
          size='xs'
          mt='sm'
          value={draft}
          onChange={(e) => {
            const next = e.currentTarget.value;
            setDraft(next);
            const normalized = normalizeHex(next);
            if (normalized) onChange(normalized);
          }}
          onBlur={() => {
            const normalized = normalizeHex(draft);
            if (normalized) {
              setDraft(normalized);
              onChangeEnd(normalized);
            } else {
              setDraft(value);
            }
          }}
          styles={{ input: { fontFamily: 'monospace' } }}
        />
      </Popover.Dropdown>
    </Popover>
  );
}

/** Small mock screen with the real resulting colors of one mode. */
function MiniPreview({
  title,
  vars,
  dark,
  primary,
  secondary,
}: {
  title: string;
  vars: PaletteVars;
  dark: boolean;
  primary: string;
  secondary: string | null;
}) {
  const text = vars.text ?? (dark ? '#f0f4ff' : '#1a1d21');
  const muted = vars.textMuted ?? (dark ? '#9ca8c7' : '#5c6370');
  // Buttons use the secondary color (the main one paints the background), same rule as the
  // real ones (palettes.paletteButtonHex + Mantine autoContrast).
  const chosen = secondary ?? primary;
  const button = !dark || contrastRatio(chosen, vars.bg) >= 3 ? chosen : vars.accent;
  const buttonText = contrastRatio(button, '#ffffff') >= contrastRatio(button, '#111111') ? '#ffffff' : '#111111';
  // Soft pieces (outline button, soft badge): same color; in dark the readable accent.
  const second = dark ? vars.accent : button;
  return (
    <div
      aria-hidden
      style={{
        background: vars.bg,
        borderRadius: 14,
        padding: 10,
        border: `1px solid ${dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)'}`,
      }}
    >
      <div style={{ fontSize: 11, fontWeight: 600, color: muted, marginBottom: 6 }}>{title}</div>
      <div style={{ background: vars.surface, borderRadius: 10, padding: 10, boxShadow: dark ? 'none' : '0 1px 3px rgba(0,0,0,0.08)' }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: text }}>Solicitud #1024</div>
        <div style={{ fontSize: 11, color: muted, margin: '2px 0 8px' }}>
          Revisión pendiente · <span style={{ color: vars.accent, fontWeight: 600 }}>Ver detalle</span>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <span
            style={{
              background: button,
              color: buttonText,
              fontSize: 11,
              fontWeight: 600,
              borderRadius: 8,
              padding: '4px 10px',
            }}
          >
            Aprobar
          </span>
          <span
            style={{
              border: `1px solid ${second}`,
              color: second,
              fontSize: 11,
              fontWeight: 600,
              borderRadius: 8,
              padding: '3px 9px',
            }}
          >
            Comentar
          </span>
          <span
            style={{
              background: `color-mix(in srgb, ${second} 16%, transparent)`,
              color: second,
              fontSize: 10,
              fontWeight: 700,
              borderRadius: 999,
              padding: '2px 8px',
            }}
          >
            Pendiente
          </span>
        </div>
      </div>
    </div>
  );
}

export function CustomColorPicker({ palette, onSelect, onPreview }: CustomColorPickerProps) {
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const active = parseCustomPalette(palette) != null;
  const start = startingColors(palette);
  const [primary, setPrimary] = useState(start.primary);
  const [secondary, setSecondary] = useState(start.secondary ?? '#6b7280');
  const [useSecondary, setUseSecondary] = useState(start.secondary != null);

  // Follow the palette chosen elsewhere (fixed palettes, duos, another tab).
  useEffect(() => {
    const next = startingColors(palette);
    setPrimary(next.primary);
    if (next.secondary) setSecondary(next.secondary);
    setUseSecondary(next.secondary != null);
  }, [palette]);

  useEffect(() => {
    return () => {
      if (persistTimer.current) clearTimeout(persistTimer.current);
    };
  }, []);

  /** Apply now; save to the profile right away (persistNow) or after a short pause. */
  const commit = (main: string, second: string | null, persistNow: boolean) => {
    const key = toCustomPaletteKey(main, second);
    if (!key) return;
    if (persistTimer.current) clearTimeout(persistTimer.current);
    if (persistNow) {
      onSelect(key);
      return;
    }
    onPreview(key);
    persistTimer.current = setTimeout(() => onSelect(key), 400);
  };

  const second = useSecondary ? secondary : null;
  const preview = appearanceFromColors(primary, second);

  return (
    <div>
      <Group justify='space-between' align='center' mb={4}>
        <Text fw={600} size='sm'>
          Color libre
        </Text>
        {active ? (
          <Group gap={4}>
            <IconCheck size={14} color='var(--mantine-primary-color-filled)' />
            <Text size='xs' c='dimmed'>
              En uso
            </Text>
          </Group>
        ) : null}
      </Group>
      <Text size='xs' c='dimmed' mb='sm'>
        Del principal sale el fondo: la página, las tarjetas y el encabezado. El secundario, si lo activa, va en todos
        los botones, enlaces y acentos; sin secundario, esos también usan el principal. Se aplican tal cual: solo se
        aclaran u oscurecen lo justo para que se lean. Queda guardado en su perfil.
      </Text>

      <Text size='xs' fw={600} c='dimmed' mb={6}>
        Ideas rápidas
      </Text>
      <Group gap={8} mb='md'>
        {IDEAS.map((idea) => {
          const selected =
            active && idea.primary === primary && (idea.secondary ?? null) === (useSecondary ? secondary : null);
          return (
            <Tooltip key={idea.label} label={idea.label} withArrow>
              <UnstyledButton
                type='button'
                aria-label={`Usar ${idea.label}`}
                aria-pressed={selected}
                onClick={() => {
                  setPrimary(idea.primary);
                  if (idea.secondary) setSecondary(idea.secondary);
                  setUseSecondary(idea.secondary != null);
                  commit(idea.primary, idea.secondary, true);
                }}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: '50%',
                  background: `linear-gradient(135deg, ${idea.primary} 0 50%, ${idea.secondary ?? idea.primary} 50% 100%)`,
                  boxShadow: selected
                    ? '0 0 0 2px var(--app-surface), 0 0 0 4px var(--mantine-primary-color-filled)'
                    : 'inset 0 0 0 1px rgba(127,127,127,0.35)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {selected ? <IconCheck size={14} color='#fff' style={{ filter: 'drop-shadow(0 0 1px rgba(0,0,0,.7))' }} /> : null}
              </UnstyledButton>
            </Tooltip>
          );
        })}
      </Group>

      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing='sm'>
        <ColorField
          label='Principal'
          hint={useSecondary ? 'Fondo, tarjetas y encabezado' : 'Fondo, botones, enlaces y acentos'}
          value={primary}
          onChange={(hex) => {
            setPrimary(hex);
            commit(hex, second, false);
          }}
          onChangeEnd={(hex) => {
            setPrimary(hex);
            commit(hex, second, true);
          }}
        />
        <div>
          <Switch
            size='sm'
            mb={8}
            label='Usar un color secundario'
            checked={useSecondary}
            onChange={(e) => {
              const on = e.currentTarget.checked;
              setUseSecondary(on);
              commit(primary, on ? secondary : null, true);
            }}
          />
          {useSecondary ? (
            <ColorField
              label='Secundario'
              hint='Botones, enlaces y acentos'
              value={secondary}
              onChange={(hex) => {
                setSecondary(hex);
                commit(primary, hex, false);
              }}
              onChangeEnd={(hex) => {
                setSecondary(hex);
                commit(primary, hex, true);
              }}
            />
          ) : (
            <Text size='xs' c='dimmed'>
              Sin secundario, los botones también usan el color principal.
            </Text>
          )}
        </div>
      </SimpleGrid>

      <Text size='xs' fw={600} c='dimmed' mt='md' mb={6}>
        Así se verá
      </Text>
      <SimpleGrid cols={2} spacing='sm'>
        <MiniPreview title='Claro' vars={preview.light} dark={false} primary={primary} secondary={second} />
        <MiniPreview title='Oscuro' vars={preview.dark} dark primary={primary} secondary={second} />
      </SimpleGrid>
      {!active ? (
        <UnstyledButton
          type='button'
          onClick={() => commit(primary, second, true)}
          mt='sm'
          style={{ fontSize: 13, fontWeight: 600, color: 'var(--mantine-primary-color-filled)' }}
        >
          Usar este color libre
        </UnstyledButton>
      ) : null}
    </div>
  );
}
