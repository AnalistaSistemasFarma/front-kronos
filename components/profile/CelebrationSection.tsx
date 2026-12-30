'use client';

import { useRef, useState } from 'react';
import { Alert, Button, Card, Group, SegmentedControl, Stack, Switch, Text, TextInput, Title, UnstyledButton } from '@mantine/core';
import { useReducedMotion } from '@mantine/hooks';
import { IconConfetti, IconPlus, IconSearch } from '@tabler/icons-react';
import toast from 'react-hot-toast';
import { throwEmojis } from '../../lib/ui/celebrate';
import {
  DEFAULT_CELEBRATION,
  MAX_CELEBRATION_EMOJIS,
  firstEmoji,
  normalizeCelebration,
  withEmoji,
  type CelebrationAction,
  type CelebrationLevel,
  type CelebrationPrefs,
} from '../../lib/ui/celebration';
import { emojiName, findEmojis } from '../../lib/ui/celebrationEmojis';
import { PREF_CELEBRATION } from '../../lib/ui/preferences';
import { useUiPreference } from '../ui/useUiPreference';
import styles from './celebrationSection.module.css';

const LEVELS: { value: CelebrationLevel; label: string }[] = [
  { value: 'low', label: 'Pocos' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'Muchos' },
];

const ACTIONS: { key: CelebrationAction; label: string }[] = [
  { key: 'task', label: 'Al cerrar una tarea' },
  { key: 'request', label: 'Al cerrar una solicitud' },
  { key: 'ticket', label: 'Al resolver un caso' },
  { key: 'authorization', label: 'Al autorizar una solicitud o una factura' },
];

/** «Celebraciones»: which emojis appear when an action is confirmed, how many and when. */
export default function CelebrationSection() {
  const [saved, save, ready] = useUiPreference<unknown>(PREF_CELEBRATION, null);
  const prefs = normalizeCelebration(saved);
  const reduced = useReducedMotion();
  const [place, setPlace] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [notSaved, setNotSaved] = useState(false);
  const placesRef = useRef<HTMLDivElement>(null);

  const change = (part: Partial<CelebrationPrefs>) => {
    setNotSaved(false);
    save({ ...prefs, ...part }, { onError: () => setNotSaved(true) });
  };

  const openPlace = (next: number | null) => {
    setPlace(next);
    setQuery('');
  };

  const changeEmojis = (emojis: string[]) => {
    // The picker goes away: the focus returns to the emojis.
    placesRef.current?.querySelectorAll('button')[Math.min(place ?? 0, emojis.length - 1)]?.focus();
    change({ emojis });
    openPlace(null);
  };

  const typed = firstEmoji(query.trim());
  const found = typed ? [[typed, 'Emoji escrito'] as const] : findEmojis(query);

  const tryIt = (button: HTMLElement) => {
    if (reduced) toast.success(<>Así se verá el aviso {prefs.emojis.join('')}</>);
    else throwEmojis(prefs, button.getBoundingClientRect());
  };

  return (
    <Card withBorder padding='lg' radius='md'>
      <Title order={3} mb='md'>
        <Group gap='xs'>
          <IconConfetti size={20} />
          Celebraciones
        </Group>
      </Title>

      <Stack gap='lg'>
        <Switch
          checked={prefs.on}
          disabled={!ready}
          onChange={(e) => change({ on: e.currentTarget.checked })}
          label='Lanzar emojis al terminar'
          description='Aparecen cuando la acción queda confirmada. No salen si hay un error o un rechazo, ni en procesos del SGC.'
        />

        {notSaved && (
          <Alert color='red' role='alert'>
            No se pudo guardar. El cambio vale solo hasta que recargue la página.
          </Alert>
        )}

        {ready && prefs.on && (
          <>
            {reduced && <Alert color='gray'>Su equipo pide menos movimiento. Los emojis se muestran quietos en el aviso.</Alert>}

            <div>
              <Text fw={600} size='sm'>
                Sus emojis
              </Text>
              <Text size='xs' c='dimmed' mb='sm'>
                Elija hasta {MAX_CELEBRATION_EMOJIS}. Toque uno para cambiarlo.
              </Text>
              <div className={styles.places} ref={placesRef}>
                {prefs.emojis.map((emoji, i) => (
                  <UnstyledButton
                    key={i}
                    className={styles.place}
                    aria-label={`Cambiar ${emoji}`}
                    aria-expanded={place === i}
                    onClick={() => openPlace(place === i ? null : i)}
                  >
                    {emoji}
                  </UnstyledButton>
                ))}
                {prefs.emojis.length < MAX_CELEBRATION_EMOJIS && (
                  <UnstyledButton
                    className={styles.place}
                    data-empty
                    aria-label='Agregar emoji'
                    aria-expanded={place === prefs.emojis.length}
                    onClick={() => openPlace(place === prefs.emojis.length ? null : prefs.emojis.length)}
                  >
                    <IconPlus size={20} />
                  </UnstyledButton>
                )}
              </div>

              {place !== null && (
                <div className={styles.picker}>
                  <TextInput
                    aria-label='Buscar emoji'
                    placeholder='Busque o escriba un emoji'
                    autoComplete='off'
                    leftSection={<IconSearch size={16} />}
                    value={query}
                    onChange={(e) => setQuery(e.currentTarget.value)}
                  />
                  {found.length > 0 ? (
                    <div className={styles.grid} role='group' aria-label='Emojis'>
                      {found.map(([emoji, words]) => (
                        <UnstyledButton key={emoji} aria-label={emojiName(words)} onClick={() => changeEmojis(withEmoji(prefs.emojis, place, emoji))}>
                          {emoji}
                        </UnstyledButton>
                      ))}
                    </div>
                  ) : (
                    <Text size='sm' c='dimmed' role='status'>
                      No hay emojis con ese nombre. También puede escribirlo con su teclado.
                    </Text>
                  )}
                  {place < prefs.emojis.length && prefs.emojis.length > 1 && (
                    <Button variant='subtle' color='red' size='xs' onClick={() => changeEmojis(prefs.emojis.filter((_, i) => i !== place))}>
                      Quitar este emoji
                    </Button>
                  )}
                </div>
              )}
            </div>

            <div>
              <Text fw={600} size='sm' mb='xs'>
                Cantidad
              </Text>
              <SegmentedControl
                aria-label='Cantidad de emojis'
                data={LEVELS}
                value={prefs.level}
                onChange={(value) => change({ level: value as CelebrationLevel })}
              />
            </div>

            <div>
              <Text fw={600} size='sm' mb='xs'>
                Cuándo aparecen
              </Text>
              <Stack gap='xs'>
                {ACTIONS.map(({ key, label }) => (
                  <Switch
                    key={key}
                    label={label}
                    checked={prefs.actions[key]}
                    onChange={(e) => change({ actions: { ...prefs.actions, [key]: e.currentTarget.checked } })}
                  />
                ))}
              </Stack>
            </div>

            <Group gap='sm'>
              <Button onClick={(e) => tryIt(e.currentTarget)}>Probar</Button>
              <Button
                variant='default'
                onClick={() => {
                  change(DEFAULT_CELEBRATION);
                  openPlace(null);
                }}
              >
                Volver a los originales
              </Button>
            </Group>
          </>
        )}
      </Stack>
    </Card>
  );
}
