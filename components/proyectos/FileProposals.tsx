'use client';

/**
 * Pending proposals of the agents to organize the project files (2026-12-22), above the file list.
 * Every folder and move is listed: the person sees the whole change before confirming it.
 * The server is the real gate (lib/proyectos/propuestas.ts).
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Group, ScrollArea, Stack, Text, Tooltip } from '@mantine/core';
import { IconArrowRight, IconCheck, IconFolderPlus, IconX } from '@tabler/icons-react';
import AgentAvatar from '../chat/AgentAvatar';
import { folderLabel } from '../../lib/proyectos/file-names';
import type { FileProposalDto } from '../../lib/proyectos/tipos';
import { apiGet, apiSend, fechaCorta } from './api';
import type { Aviso } from './ui';

export default function FileProposals({
  idProject,
  refreshKey,
  onNotice,
  onChanged,
}: {
  idProject: number;
  /** Changes when the project is loaded again: the proposals are read again too. */
  refreshKey: unknown;
  onNotice: (notice: Aviso) => void;
  /** After a decision: reloads the files of the project. */
  onChanged: () => Promise<void>;
}) {
  const [proposals, setProposals] = useState<FileProposalDto[]>([]);
  const [deciding, setDeciding] = useState<number | null>(null);
  const base = `/api/proyectos/${idProject}`;

  const load = useCallback(async () => {
    const r = await apiGet<{ proposals: FileProposalDto[] }>(`${base}/archivos/proposals`, 'No se pudieron leer las propuestas de los asistentes.');
    if (r.ok) setProposals(r.data.proposals);
  }, [base]);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const decide = async (p: FileProposalDto, confirm: boolean) => {
    setDeciding(p.id);
    // "accion" is the contract of the shared decision endpoint.
    const body = { accion: confirm ? 'confirmar' : 'rechazar' };
    const r = await apiSend<{ resultado?: string }>('POST', `${base}/propuestas/${p.id}`, body, 'No se pudo decidir la propuesta.');
    if (!r.ok) onNotice({ tipo: 'error', texto: r.error });
    else if (confirm) onNotice({ tipo: 'ok', texto: r.data.resultado ?? 'Propuesta confirmada.' });
    else onNotice({ tipo: 'advertencia', texto: 'Propuesta rechazada: no se cambió nada.' });
    await onChanged();
    await load();
    setDeciding(null);
  };

  if (proposals.length === 0) return null;
  return (
    <Stack gap={8} data-testid='file-proposals'>
      {proposals.map((p) => {
        const blocked = p.motivo ?? p.problem;
        return (
          <Card key={p.id} withBorder radius='md' p='sm' style={{ borderColor: 'var(--mantine-color-grape-light-color)' }} data-testid='file-proposal'>
            <Stack gap={8}>
              <Group gap='sm' wrap='nowrap'>
                {p.agent && (
                  <AgentAvatar code={p.agent.code} displayName={p.agent.displayName} avatarUrl={p.agent.avatarUrl} avatarVersion={p.agent.avatarVersion} size={32} showStatus={false} withTooltip={false} />
                )}
                <div style={{ minWidth: 0 }}>
                  <Group gap={6}>
                    <Badge size='xs' variant='light' color='grape'>
                      {p.kindLabel}
                    </Badge>
                    <Text size='xs' c='dimmed'>
                      {p.agent?.displayName ?? 'Asistente'} · {fechaCorta(p.createdAt)}
                    </Text>
                  </Group>
                  <Text size='sm' fw={600}>
                    Propone organizar los archivos. Nada cambia hasta que se confirme.
                  </Text>
                </div>
              </Group>
              <ScrollArea.Autosize mah={260} type='auto'>
                <Stack gap={4}>
                  {p.newFolders.map((f) => (
                    <Group key={f} gap={6} wrap='nowrap'>
                      <IconFolderPlus size={16} color='var(--mantine-color-yellow-6)' style={{ flexShrink: 0 }} aria-hidden />
                      <Text size='sm' style={{ wordBreak: 'break-word' }}>
                        Carpeta nueva: {f}
                      </Text>
                    </Group>
                  ))}
                  {p.moves.map((m) => (
                    <Group key={`${m.from ?? ''}/${m.fileName}`} gap={6} wrap='nowrap' align='flex-start'>
                      <IconArrowRight size={16} style={{ flexShrink: 0, marginTop: 3 }} aria-hidden />
                      <Text size='sm' style={{ wordBreak: 'break-word' }}>
                        {m.fileName}
                        <Text span size='xs' c='dimmed'>
                          {' '}
                          · de {folderLabel(m.from)} a {folderLabel(m.to)}
                        </Text>
                      </Text>
                    </Group>
                  ))}
                  {p.newFolders.length === 0 && p.moves.length === 0 && (
                    <Text size='sm' c='dimmed'>
                      Los archivos ya están organizados así.
                    </Text>
                  )}
                </Stack>
              </ScrollArea.Autosize>
              {p.problem && (
                <Alert color='yellow' radius='md' py={6}>
                  {p.problem}
                </Alert>
              )}
              <Group gap={6} justify='flex-end'>
                <Button
                  size='xs'
                  variant='subtle'
                  color='gray'
                  leftSection={<IconX size={14} />}
                  disabled={!p.puedoConfirmar || deciding !== null}
                  onClick={() => void decide(p, false)}
                  data-testid='file-proposal-reject'
                >
                  Rechazar
                </Button>
                <Tooltip label={blocked ?? ''} disabled={!blocked} withArrow multiline maw={260}>
                  <div>
                    <Button
                      size='xs'
                      color='green'
                      leftSection={<IconCheck size={14} />}
                      disabled={Boolean(blocked) || deciding !== null}
                      loading={deciding === p.id}
                      onClick={() => void decide(p, true)}
                      data-testid='file-proposal-confirm'
                    >
                      Confirmar
                    </Button>
                  </div>
                </Tooltip>
              </Group>
            </Stack>
          </Card>
        );
      })}
    </Stack>
  );
}
