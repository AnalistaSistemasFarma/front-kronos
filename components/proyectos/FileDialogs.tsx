'use client';

/**
 * Dialogs of the project Files tab (2026-12-21, SynerLink conv. 1 msg 58354): rename a file or a folder,
 * move files to another folder ("Mover a…", keyboard and phone friendly) and the history of changes.
 * The server is the real gate (lib/proyectos/file-manage-db.ts); these only collect the input.
 */
import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Group, Loader, Modal, Radio, ScrollArea, Stack, Text, TextInput } from '@mantine/core';
import { IconFolder, IconHome } from '@tabler/icons-react';
import type { FileEventDto } from '../../lib/proyectos/tipos';
import { fileExtension } from '../../lib/proyectos/file-names';
import { fechaCorta } from './api';

export type RenameOutcome = { ok: true } | { ok: false; error: string; suggestion?: string };

/** Rename a file (`keepExtension`: the extension is shown apart and always kept) or a folder. */
export function RenameDialog({
  opened,
  title,
  label,
  initialName,
  keepExtension,
  onClose,
  onSave,
}: {
  opened: boolean;
  title: string;
  label: string;
  initialName: string;
  keepExtension: boolean;
  onClose: () => void;
  onSave: (name: string) => Promise<RenameOutcome>;
}) {
  const ext = keepExtension ? fileExtension(initialName) : '';
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!opened) return;
    setValue(ext ? initialName.slice(0, initialName.length - ext.length) : initialName);
    setError(null);
  }, [opened, initialName, ext]);

  const save = async () => {
    if (!value.trim() || busy) return;
    setBusy(true);
    const r = await onSave(`${value.trim()}${ext}`);
    setBusy(false);
    if (r.ok) return onClose();
    setError(r.error);
    if (r.suggestion) setValue(ext ? r.suggestion.slice(0, r.suggestion.length - ext.length) : r.suggestion);
  };

  return (
    <Modal opened={opened} onClose={() => !busy && onClose()} title={title} centered radius='lg'>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Stack gap='sm'>
          <TextInput
            size='md'
            label={label}
            value={value}
            onChange={(e) => setValue(e.currentTarget.value)}
            rightSection={ext ? <Text size='sm' c='dimmed'>{ext}</Text> : undefined}
            rightSectionWidth={ext ? Math.min(90, 14 + ext.length * 9) : undefined}
            maxLength={200}
            autoFocus
            autoComplete='off'
            data-1p-ignore='true'
            data-lpignore='true'
            error={error}
            description={ext ? 'La extensión se conserva.' : undefined}
            data-testid='project-rename-input'
          />
          {error && /Ya existe/.test(error) && <Text size='xs' c='dimmed'>Le propusimos un nombre libre; puede guardarlo o cambiarlo.</Text>}
          <Group justify='flex-end' gap='xs'>
            <Button variant='default' onClick={onClose} disabled={busy}>
              Cancelar
            </Button>
            <Button type='submit' loading={busy} disabled={!value.trim()} data-testid='project-rename-save'>
              Guardar
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

/** "Mover a…": one radio per folder (the root first). Works with the keyboard (arrows) and by touch. */
export function MoveDialog({
  opened,
  count,
  folders,
  currentFolder,
  onClose,
  onMove,
}: {
  opened: boolean;
  count: number;
  folders: readonly string[];
  /** Folder of the files when they all share one (that option is disabled). */
  currentFolder: string | null | undefined;
  onClose: () => void;
  onMove: (folder: string | null) => Promise<void>;
}) {
  const [target, setTarget] = useState<string>('');
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (opened) {
      setTarget('');
      setFilter('');
    }
  }, [opened]);
  const sorted = useMemo(() => [...folders].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' })), [folders]);
  const shown = filter.trim() ? sorted.filter((f) => f.toLowerCase().includes(filter.trim().toLowerCase())) : sorted;
  const rootValue = '\u0000root';
  const chosen = target === '' ? undefined : target === rootValue ? null : target;

  return (
    <Modal opened={opened} onClose={() => !busy && onClose()} title={count === 1 ? 'Mover el archivo a…' : `Mover ${count} archivos a…`} centered radius='lg'>
      <Stack gap='sm'>
        {sorted.length > 8 && (
          <TextInput size='md' placeholder='Buscar carpeta' value={filter} onChange={(e) => setFilter(e.currentTarget.value)} autoComplete='off' aria-label='Buscar carpeta' />
        )}
        <ScrollArea.Autosize mah={320}>
          <Radio.Group value={target} onChange={setTarget} name='project-move-target' aria-label='Carpeta destino'>
            <Stack gap={10} py={4}>
              <Radio
                value={rootValue}
                disabled={currentFolder === null}
                label={
                  <Group gap={6} wrap='nowrap'>
                    <IconHome size={16} />
                    <span>Raíz del proyecto</span>
                  </Group>
                }
                data-testid='project-move-option'
              />
              {shown.map((f) => (
                <Radio
                  key={f}
                  value={f}
                  disabled={currentFolder === f}
                  label={
                    <Group gap={6} wrap='nowrap'>
                      <IconFolder size={16} color='var(--mantine-color-yellow-6)' />
                      <span style={{ wordBreak: 'break-word' }}>{f}</span>
                    </Group>
                  }
                  data-testid='project-move-option'
                />
              ))}
            </Stack>
          </Radio.Group>
        </ScrollArea.Autosize>
        <Group justify='flex-end' gap='xs'>
          <Button variant='default' onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button
            disabled={chosen === undefined}
            loading={busy}
            onClick={async () => {
              if (chosen === undefined) return;
              setBusy(true);
              await onMove(chosen);
              setBusy(false);
              onClose();
            }}
            data-testid='project-move-confirm'
          >
            Mover
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** History of the changes of the project files (rename, move, order, folders). */
export function FileHistoryDialog({ opened, onClose, load }: { opened: boolean; onClose: () => void; load: () => Promise<FileEventDto[] | null> }) {
  const [events, setEvents] = useState<FileEventDto[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!opened) return;
    let live = true;
    setEvents(null);
    setFailed(false);
    void load().then((r) => {
      if (!live) return;
      if (r) setEvents(r);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [opened, load]);

  return (
    <Modal opened={opened} onClose={onClose} title='Historial de cambios de los archivos' centered radius='lg' size='lg'>
      {failed ? (
        <Alert color='red'>No se pudo cargar el historial.</Alert>
      ) : events === null ? (
        <Group justify='center' py='md'>
          <Loader size='sm' />
        </Group>
      ) : events.length === 0 ? (
        <Text size='sm' c='dimmed'>
          Todavía no hay cambios registrados.
        </Text>
      ) : (
        <ScrollArea.Autosize mah={420}>
          <Stack gap='xs' data-testid='project-file-history'>
            {events.map((e) => (
              <div key={e.id} style={{ borderBottom: '1px solid var(--mantine-color-default-border)', paddingBottom: 6 }} data-testid='project-file-history-item'>
                <Text size='sm'>{e.detail}</Text>
                <Text size='xs' c='dimmed'>
                  {e.actionLabel} · {e.by ?? 'Asistente'} · {fechaCorta(e.at)}
                </Text>
              </div>
            ))}
          </Stack>
        </ScrollArea.Autosize>
      )}
    </Modal>
  );
}
