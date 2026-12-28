'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { ActionIcon, Box, Indicator, Popover, ScrollArea, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconSchool } from '@tabler/icons-react';
import { BREAK_LONG_WORDS, popoverListHeight, popoverWidth } from '../../lib/ui/popoverWidth';
import { ariaPendientes, etiquetaPendientes } from '../../lib/formacion/reglas';
import {
  PENDING_TRAINING_TTL_MS,
  clearPendingTraining,
  hasLoadedPendingTraining,
  loadPendingTraining,
  usePendingTraining,
  type PendingTraining,
} from '../../lib/formacion/pendingStore';

/**
 * Ícono de FORMACIÓN en la cabecera (Nicolás Rivera, 2026-10-26): cursos o
 * videos nuevos pendientes por ver, que nacen de una divulgación. Mismo aspecto
 * que el Correo y Proyectos: ActionIcon «subtle» gris, ícono Tabler de 18 px,
 * tooltip y contador rojo. Solo aparece si hay pendientes. La consulta es
 * diferida, se repite cada 3 min con la pestaña visible y nunca muestra errores.
 */
const RETRASO_MS = 2500;

export const urlPendiente = (p: Pick<PendingTraining, 'courseId'>) => `/process/formacion?vista=estudiante&curso=${p.courseId}`;

export default function FormacionHeaderIcon() {
  const { status } = useSession();
  const pathname = usePathname();
  const { total: loadedTotal, items, shownInPage } = usePendingTraining();
  const total = loadedTotal ?? 0;
  const [abierto, setAbierto] = useState(false);

  useEffect(() => {
    if (status !== 'authenticated') {
      clearPendingTraining();
      return;
    }
    const t = setTimeout(() => void loadPendingTraining(), RETRASO_MS);
    const refresh = () => {
      if (document.visibilityState === 'visible') void loadPendingTraining();
    };
    document.addEventListener('visibilitychange', refresh);
    const interval = setInterval(refresh, PENDING_TRAINING_TTL_MS);
    return () => {
      clearTimeout(t);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [status]);

  // Al volver de Formación, el pendiente que se abrió ya no debe contar.
  useEffect(() => {
    if (status === 'authenticated' && hasLoadedPendingTraining() && !pathname?.startsWith('/process/formacion')) void loadPendingTraining({ force: true });
  }, [pathname, status]);

  // The home page on phones lists them (2026-12-28).
  if (shownInPage) return null;
  if (status !== 'authenticated' || total <= 0) return null;
  const etiqueta = etiquetaPendientes(total);

  return (
    <Popover opened={abierto} onChange={setAbierto} width={popoverWidth(340)} position='bottom-end' shadow='md' withArrow classNames={{ arrow: 'max-md:hidden' }}>
      <Popover.Target>
        <Indicator label={etiqueta ?? undefined} size={16} disabled={!etiqueta} color='red' offset={4}>
          <Tooltip label='Formación: pendientes por ver' withArrow disabled={abierto}>
            <ActionIcon
              variant='subtle'
              color='gray'
              aria-label={ariaPendientes(total)}
              onClick={() => setAbierto((v) => !v)}
              data-testid='header-formacion'
            >
              <IconSchool size={18} />
            </ActionIcon>
          </Tooltip>
        </Indicator>
      </Popover.Target>
      <Popover.Dropdown p={0}>
        <Box px='md' py='sm' style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
          <Text fw={700} size='sm'>
            Formación · pendientes por ver
          </Text>
          <Text size='xs' c='dimmed'>
            Cursos y videos nuevos que le divulgaron.
          </Text>
        </Box>
        <ScrollArea.Autosize style={BREAK_LONG_WORDS} mah={popoverListHeight(360, 200)}>
          <Stack gap={0}>
            {items.map((p) => (
              <UnstyledButton
                key={p.id}
                component={Link}
                href={urlPendiente(p)}
                prefetch={false}
                onClick={() => setAbierto(false)}
                px='md'
                py='sm'
                style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
                data-testid='pendiente-formacion'
              >
                <Text size='sm' fw={600} lineClamp={1}>
                  {p.material ? `Nuevo: ${p.material}` : `Nuevo curso: ${p.titulo}`}
                </Text>
                {p.material && (
                  <Text size='xs' c='dimmed' lineClamp={1}>
                    {p.titulo}
                  </Text>
                )}
                {p.mensaje && (
                  <Text size='xs' c='dimmed' lineClamp={2}>
                    {p.mensaje}
                  </Text>
                )}
                <Text size='xs' c='dimmed'>
                  {new Date(p.divulgadoAt).toLocaleDateString('es-CO', { day: '2-digit', month: 'short' })}
                </Text>
              </UnstyledButton>
            ))}
          </Stack>
        </ScrollArea.Autosize>
        {total > items.length && (
          <Text size='xs' c='dimmed' ta='center' py='xs'>
            Y {total - items.length} más en Formación.
          </Text>
        )}
      </Popover.Dropdown>
    </Popover>
  );
}
