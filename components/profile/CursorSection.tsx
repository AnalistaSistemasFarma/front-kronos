'use client';

import { useEffect, useState } from 'react';
import { Alert, Card, Group, Radio, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import { IconPointer } from '@tabler/icons-react';
import {
  currentAccent,
  normalizeCursor,
  type CursorPrefs,
  type CursorSet,
  type CursorSize,
  type CursorState,
  type DrawnSet,
} from '../../lib/theme/cursor';
import { drawCursor } from '../../lib/theme/cursorArt';
import { PREF_CURSOR } from '../../lib/ui/preferences';
import { useTheme } from '../providers';
import { useUiPreference } from '../ui/useUiPreference';
import styles from './cursorSection.module.css';

const SETS: { key: DrawnSet; name: string; hint: string }[] = [
  { key: 'ink', name: 'Tinta', hint: 'Oscuro con borde blanco' },
  { key: 'soft', name: 'Suave', hint: 'Blanco, de formas redondas' },
  { key: 'accent', name: 'Color de la paleta', hint: 'Usa el color que usted eligió' },
  { key: 'stroke', name: 'Trazo', hint: 'Solo líneas, sin mano' },
  { key: 'pixel', name: 'Píxel', hint: 'Dibujado en cuadros' },
  { key: 'signal', name: 'Alto contraste', hint: 'Más grueso, para ver mejor' },
];

const SIZES: { value: CursorSize; label: string }[] = [
  { value: 'small', label: 'Pequeño' },
  { value: 'normal', label: 'Normal' },
  { value: 'large', label: 'Grande' },
];

const STATES: [CursorState, string][] = [
  ['default', 'Normal'],
  ['pointer', 'Enlace o botón'],
  ['text', 'Texto'],
  ['wait', 'Espera'],
  ['progress', 'En proceso'],
  ['grab', 'Se puede arrastrar'],
  ['grabbing', 'Arrastrando'],
  ['move', 'Mover'],
  ['ew-resize', 'Ancho'],
  ['ns-resize', 'Alto'],
  ['nwse-resize', 'Diagonal 1'],
  ['nesw-resize', 'Diagonal 2'],
  ['not-allowed', 'No permitido'],
  ['help', 'Ayuda'],
  ['crosshair', 'Precisión'],
  ['zoom-in', 'Ampliar'],
  ['zoom-out', 'Reducir'],
];

/** One of the drawings, in a tile of the settings. */
function Drawing({ set, state, accent }: { set: DrawnSet; state: CursorState; accent: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- a drawing made here, not a file
  return <img src={drawCursor(set, state, { accent, frame: 3 }).url} width={32} height={32} alt='' draggable={false} />;
}

/** «Cursor»: the drawing of the mouse, its size and a place to try each state. */
export default function CursorSection() {
  const [saved, save, ready] = useUiPreference<unknown>(PREF_CURSOR, null);
  const prefs = normalizeCursor(saved);
  const { set } = prefs;
  const { theme, palette } = useTheme();
  const [accent, setAccent] = useState('#1f3a8a');
  const [notSaved, setNotSaved] = useState(false);

  // After the page paints the new palette.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setAccent(currentAccent()));
    return () => cancelAnimationFrame(frame);
  }, [theme, palette]);

  const change = (part: Partial<CursorPrefs>) => {
    setNotSaved(false);
    save({ ...prefs, ...part }, { onError: () => setNotSaved(true) });
  };

  return (
    <Card withBorder padding='lg' radius='md'>
      <Title order={3} mb='md'>
        <Group gap='xs'>
          <IconPointer size={20} />
          Cursor
        </Group>
      </Title>

      <Stack gap='lg'>
        <Alert color='gray' className={styles.touchOnly}>
          En el celular no hay cursor. Su elección se aplica cuando usa un mouse.
        </Alert>

        {notSaved && (
          <Alert color='red' role='alert'>
            No se pudo guardar. El cambio vale solo hasta que recargue la página.
          </Alert>
        )}

        <Radio.Group
          label='Estilo del cursor'
          description='Cada dibujo se muestra sobre fondo claro y sobre fondo oscuro.'
          value={ready ? set : null}
          onChange={(value) => change({ set: value as CursorSet })}
        >
          <div className={styles.sets}>
            <Radio.Card value='original' className={styles.set} data-wide disabled={!ready}>
              <span className={styles.name}>Original</span>
              <span className={styles.hint}>El cursor de su equipo, sin cambios</span>
            </Radio.Card>
            {SETS.map(({ key, name, hint }) => (
              <Radio.Card key={key} value={key} className={styles.set} disabled={!ready}>
                <span className={styles.drawings}>
                  {['light', 'dark'].map((side) => (
                    <span key={side} data-side={side}>
                      {(['default', 'pointer', 'grab'] as const).map((state) => (
                        <Drawing key={state} set={key} state={state} accent={accent} />
                      ))}
                    </span>
                  ))}
                </span>
                <span className={styles.name}>{name}</span>
                <span className={styles.hint}>{hint}</span>
              </Radio.Card>
            ))}
          </div>
        </Radio.Group>

        {ready && set !== 'original' && (
          <div>
            <Text fw={600} size='sm' mb='xs'>
              Tamaño
            </Text>
            <SegmentedControl
              aria-label='Tamaño del cursor'
              data={SIZES}
              value={prefs.size}
              onChange={(value) => change({ size: value as CursorSize })}
            />
          </div>
        )}

        <div>
          <Text fw={600} size='sm'>
            Pruebe cada estado
          </Text>
          <Text size='xs' c='dimmed' mb='sm'>
            Pase el mouse sobre cada cuadro. En Espera y En proceso el cursor gira.
          </Text>
          <div className={styles.states}>
            {STATES.map(([state, name]) => (
              <div key={state} className={styles.state} style={{ cursor: state }}>
                {set !== 'original' && <Drawing set={set} state={state} accent={accent} />}
                {name}
              </div>
            ))}
          </div>
        </div>
      </Stack>
    </Card>
  );
}
