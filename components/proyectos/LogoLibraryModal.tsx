'use client';

import { useMemo, useRef, useState } from 'react';
import { Button, Group, Modal, ScrollArea, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import {
  IconCheck,
  IconSearch,
} from '@tabler/icons-react';
import { LIBRARY_GROUPS, type LibraryIcon } from './logoLibrary';
import { PROJECT_LOGO_MAX_BYTES, PROJECT_LOGO_SIZE_PX } from '../../lib/proyectos/logo-rules';
import css from './proyectos.module.css';

/**
 * Logo library (2026-12-03): ready-made logos built from Tabler icons (already a dependency) on a
 * colored tile. The browser draws the chosen icon into a PNG/WebP and it is saved exactly like an
 * uploaded logo, so no extra table or API is needed.
 */

/** Tile colors: two stops of the same hue (the logo is the project identity, it does not follow the theme). */
const TILE_COLORS = [
  { key: 'blue', label: 'Azul', from: '#3b82f6', to: '#1d4ed8' },
  { key: 'purple', label: 'Morado', from: '#a855f7', to: '#6d28d9' },
  { key: 'teal', label: 'Turquesa', from: '#14b8a6', to: '#0f766e' },
  { key: 'green', label: 'Verde', from: '#22c55e', to: '#15803d' },
  { key: 'orange', label: 'Naranja', from: '#f97316', to: '#c2410c' },
  { key: 'red', label: 'Rojo', from: '#ef4444', to: '#b91c1c' },
  { key: 'pink', label: 'Rosa', from: '#ec4899', to: '#be185d' },
  { key: 'slate', label: 'Grafito', from: '#475569', to: '#1e293b' },
] as const;

type TileColor = (typeof TILE_COLORS)[number];

const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo dibujar el ícono.'));
    img.src = src;
  });

/** Draws the icon (taken from its rendered <svg>) in white on a rounded gradient tile. */
async function renderLibraryLogo(svg: SVGSVGElement, color: TileColor): Promise<Blob> {
  const size = PROJECT_LOGO_SIZE_PX;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Su navegador no permite preparar la imagen.');

  const gradient = ctx.createLinearGradient(0, 0, size, size);
  gradient.addColorStop(0, color.from);
  gradient.addColorStop(1, color.to);
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.roundRect(0, 0, size, size, size * 0.22);
  ctx.fill();
  // Soft top highlight (glass feel).
  const shine = ctx.createLinearGradient(0, 0, 0, size);
  shine.addColorStop(0, 'rgba(255,255,255,0.22)');
  shine.addColorStop(0.5, 'rgba(255,255,255,0)');
  ctx.fillStyle = shine;
  ctx.fill();

  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', '256');
  clone.setAttribute('height', '256');
  clone.setAttribute('stroke', '#ffffff');
  clone.setAttribute('color', '#ffffff');
  const markup = new XMLSerializer().serializeToString(clone).replaceAll('currentColor', '#ffffff');
  const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`);
  const iconSize = size * 0.56;
  ctx.drawImage(img, (size - iconSize) / 2, (size - iconSize) / 2, iconSize, iconSize);

  const toBlob = (type: string, quality?: number) => new Promise<Blob | null>((r) => canvas.toBlob(r, type, quality));
  let blob = await toBlob('image/webp', 0.92);
  if (!blob || blob.type !== 'image/webp') blob = await toBlob('image/png');
  if (!blob || blob.size > PROJECT_LOGO_MAX_BYTES) throw new Error('No se pudo preparar el logo.');
  return blob;
}

export default function LogoLibraryModal({
  opened,
  onClose,
  onPick,
}: {
  opened: boolean;
  onClose: () => void;
  /** Returns the ready-to-upload image; the caller saves it (pending or right away). */
  onPick: (blob: Blob) => Promise<void> | void;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<LibraryIcon | null>(null);
  const [color, setColor] = useState<TileColor>(TILE_COLORS[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previewRef = useRef<HTMLSpanElement>(null);

  const groups = useMemo(() => {
    const needle = normalize(query);
    if (!needle) return LIBRARY_GROUPS;
    return LIBRARY_GROUPS.map((g) => ({
      ...g,
      icons: g.icons.filter((i) => normalize(`${i.label} ${i.tags} ${g.label}`).includes(needle)),
    })).filter((g) => g.icons.length > 0);
  }, [query]);

  const use = async () => {
    const svg = previewRef.current?.querySelector('svg');
    if (!selected || !svg) return;
    setBusy(true);
    setError(null);
    try {
      await onPick(await renderLibraryLogo(svg, color));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo preparar el logo.');
    } finally {
      setBusy(false);
    }
  };

  const Preview = selected?.Icon;

  return (
    <Modal opened={opened} onClose={() => !busy && onClose()} title='Biblioteca de logos' size='lg' radius='lg' centered>
      <Stack gap='md'>
        <Group gap='md' wrap='nowrap' align='center'>
          <span
            className={css.libraryPreview}
            style={{ background: `linear-gradient(135deg, ${color.from}, ${color.to})` }}
            ref={previewRef}
            aria-hidden
          >
            {Preview ? <Preview size={44} stroke={1.8} color='#ffffff' /> : null}
          </span>
          <Stack gap={6} style={{ minWidth: 0, flex: 1 }}>
            <Text size='sm' fw={600}>
              {selected ? selected.label : 'Elija un ícono'}
            </Text>
            <Group gap={6} role='radiogroup' aria-label='Color del logo'>
              {TILE_COLORS.map((c) => (
                <UnstyledButton
                  key={c.key}
                  role='radio'
                  aria-checked={color.key === c.key}
                  aria-label={c.label}
                  title={c.label}
                  className={css.librarySwatch}
                  data-active={color.key === c.key || undefined}
                  style={{ background: `linear-gradient(135deg, ${c.from}, ${c.to})` }}
                  onClick={() => setColor(c)}
                >
                  {color.key === c.key ? <IconCheck size={12} color='#ffffff' stroke={3} /> : null}
                </UnstyledButton>
              ))}
            </Group>
          </Stack>
        </Group>

        <TextInput
          placeholder='Buscar: bodega, factura, laboratorio, ia…'
          leftSection={<IconSearch size={16} />}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          radius='xl'
          aria-label='Buscar ícono'
        />

        <ScrollArea.Autosize mah={320} type='auto' offsetScrollbars>
          <Stack gap='sm'>
            {groups.length === 0 ? (
              <Text size='sm' c='dimmed' ta='center' py='md'>
                Ningún ícono coincide con «{query.trim()}».
              </Text>
            ) : (
              groups.map((g) => (
                <div key={g.key}>
                  <Text size='xs' fw={700} c='dimmed' tt='uppercase' mb={6}>
                    {g.label}
                  </Text>
                  <div className={css.libraryGrid}>
                    {g.icons.map((i) => (
                      <UnstyledButton
                        key={i.key}
                        className={css.libraryItem}
                        data-active={selected?.key === i.key || undefined}
                        onClick={() => setSelected(i)}
                        aria-label={i.label}
                        aria-pressed={selected?.key === i.key}
                        title={i.label}
                      >
                        <i.Icon size={22} stroke={1.8} />
                      </UnstyledButton>
                    ))}
                  </div>
                </div>
              ))
            )}
          </Stack>
        </ScrollArea.Autosize>

        {error && (
          <Text size='xs' c='red'>
            {error}
          </Text>
        )}

        <Group justify='flex-end' gap='sm'>
          <Button variant='default' radius='xl' onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button radius='xl' onClick={() => void use()} disabled={!selected} loading={busy}>
            Usar este logo
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
