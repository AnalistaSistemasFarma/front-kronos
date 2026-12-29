'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Alert, Badge, Box, Button, Card, Group, Loader, SegmentedControl, SimpleGrid, Stack, Table, Text, TextInput, Title, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconAlertTriangle, IconCheck, IconChevronRight, IconPlus, IconSearch, IconSettings } from '@tabler/icons-react';
import toast from 'react-hot-toast';
import { isOtPlanta, OT_BASE_URL, OT_DIAS_CERRADAS, OT_PLANTA_COLOR, OT_PLANTA_LABEL, OT_ROL_LABEL } from '../../lib/bitacora-proceso/constants';

/** Planta con su color (2026-11-26): que nadie registre en la bitácora de la otra planta. */
function BadgePlanta({ planta, size = 'lg', sinPlanta = false }: { planta: number | null; size?: 'md' | 'lg'; sinPlanta?: boolean }) {
  if (!isOtPlanta(planta)) {
    // Abiertas antes de la planta: se marcan para que el supervisor se la asigne.
    return sinPlanta ? (
      <Badge color='yellow' variant='outline' size={size} data-testid='ot-sin-planta'>
        Sin planta
      </Badge>
    ) : null;
  }
  return (
    <Badge color={OT_PLANTA_COLOR[planta]} variant='filled' size={size} data-testid='ot-planta-badge'>
      {OT_PLANTA_LABEL[planta]}
    </Badge>
  );
}
import type { OrdenResumen } from '../../lib/bitacora-proceso/db';
import type { OtCompanyAccess } from '../../lib/bitacora-proceso/rules';
import NuevaOrdenModal from './NuevaOrdenModal';
import { codigoOt, fmtFechaHora, haceCuanto, otHref, turnoLabel, useOtFetch } from './otClient';
import { phoneBarButton } from '@/lib/phone-bar-button';

/**
 * Listado (pantalla 1). Celular primero: tarjetas grandes de las bitácoras
 * ABIERTAS (una columna en el celular), buscador por lote/producto/OP y las
 * CERRADAS de los últimos 30 días (tarjetas en el celular, tabla en escritorio).
 * El botón «Nueva bitácora» (solo Gestión) queda fijo abajo en el celular.
 */
/** Estado de los vistos buenos de una cerrada (B2): «Completa» o qué falta. */
function estadoVistos(o: OrdenResumen): string {
  if (o.verificada) return 'Completa';
  return o.pendiente ? `Falta: ${OT_ROL_LABEL[o.pendiente].toLowerCase()}` : 'Por revisar';
}

export default function OtListado({ company }: { company: OtCompanyAccess }) {
  const router = useRouter();
  const desktop = useMediaQuery('(min-width: 48em)') ?? false;
  const { data, error, loading } = useOtFetch<{ ordenes: OrdenResumen[] }>(`/api/bitacora-proceso?company=${company.idCompany}`, 60_000);
  const [buscar, setBuscar] = useState('');
  const [plantaFiltro, setPlantaFiltro] = useState<'TODAS' | '1' | '2'>('TODAS');
  const [nueva, setNueva] = useState(false);
  const [creada, setCreada] = useState<string | null>(null);

  const filtradas = useMemo(() => {
    const todas = data?.ordenes ?? [];
    const all = plantaFiltro === 'TODAS' ? todas : todas.filter((o) => String(o.planta) === plantaFiltro);
    const q = buscar.trim().toLowerCase();
    if (!q) return all;
    return all.filter((o) =>
      [o.lote, o.producto, o.itemCode ?? '', o.sapOpDocNum ? String(o.sapOpDocNum) : '', codigoOt(o.consecutivo)].some((v) => v.toLowerCase().includes(q))
    );
  }, [data, buscar, plantaFiltro]);
  const abiertas = filtradas.filter((o) => o.estado === 'ABIERTA');
  const cerradas = filtradas.filter((o) => o.estado === 'CERRADA');
  const ir = (o: OrdenResumen) => router.push(otHref(`${OT_BASE_URL}/${o.id}`, company.idCompany));
  // R3 (2026-10-17): abren el supervisor (Gestión) o el jefe de producción asignado.
  const puedeAbrir = company.canOpen ?? company.canManage;
  const conBarra = (company.canManage || puedeAbrir) && !desktop;

  return (
    <Stack gap='md' pb={conBarra ? 88 : 0}>
      {creada && (
        <Alert color='green' icon={<IconCheck size={18} />} withCloseButton onClose={() => setCreada(null)} data-testid='ot-creada'>
          {creada}
        </Alert>
      )}
      {error && (
        <Alert color='red' icon={<IconAlertTriangle size={18} />} data-testid='ot-listado-error'>
          {error}
        </Alert>
      )}

      {(company.canManage || puedeAbrir) && desktop && (
        <Group justify='flex-end' gap='sm'>
          {company.canManage && (
            <Button variant='default' size='md' leftSection={<IconSettings size={18} />} component={Link} href={otHref(`${OT_BASE_URL}/gestion`, company.idCompany)}>
              Catálogo y operarios
            </Button>
          )}
          {puedeAbrir && (
            <Button size='md' leftSection={<IconPlus size={18} />} onClick={() => setNueva(true)} data-testid='ot-nueva'>
              Nueva bitácora
            </Button>
          )}
        </Group>
      )}

      <TextInput
        size='md'
        placeholder='Buscar por lote, producto, OP o número de bitácora'
        leftSection={<IconSearch size={18} />}
        value={buscar}
        onChange={(e) => setBuscar(e.currentTarget.value)}
        data-testid='ot-buscar'
      />
      <SegmentedControl
        size='md'
        value={plantaFiltro}
        onChange={(v) => setPlantaFiltro(v as 'TODAS' | '1' | '2')}
        data={[{ value: 'TODAS', label: 'Todas las plantas' }, { value: '1', label: OT_PLANTA_LABEL[1] }, { value: '2', label: OT_PLANTA_LABEL[2] }]}
        data-testid='ot-filtro-planta'
      />

      <Title order={2} size='h3'>
        Abiertas <Badge variant='light' size='lg' ml={6}>{abiertas.length}</Badge>
      </Title>
      {loading && !data ? (
        <Group justify='center' py='lg'>
          <Loader />
        </Group>
      ) : abiertas.length === 0 ? (
        <Card withBorder radius='md' p='lg'>
          <Text c='dimmed'>
            No hay bitácoras abiertas{buscar ? ' que coincidan' : ''}.
            {puedeAbrir ? ' Abra una con Nueva bitácora.' : ' El supervisor o el jefe de producción debe abrir la bitácora del turno.'}
          </Text>
        </Card>
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing='md'>
          {abiertas.map((o) => (
            <UnstyledButton key={o.id} onClick={() => ir(o)} style={{ display: 'block', width: '100%' }} data-testid='ot-abierta'>
              <Card
                withBorder
                shadow='sm'
                radius='md'
                p='md'
                h='100%'
                style={isOtPlanta(o.planta) ? { borderLeft: `8px solid var(--mantine-color-${OT_PLANTA_COLOR[o.planta]}-6)` } : undefined}
              >
                <Group justify='space-between' wrap='nowrap' mb={6}>
                  <Group gap={8} wrap='nowrap'>
                    <Text fw={700} size='lg'>{codigoOt(o.consecutivo)}</Text>
                    <BadgePlanta planta={o.planta} sinPlanta />
                  </Group>
                  <Group gap={6} wrap='nowrap'>
                    <Badge color='green' variant='light' size='lg'>Abierta</Badge>
                    <IconChevronRight size={20} />
                  </Group>
                </Group>
                <Text fw={600} lineClamp={2}>{o.producto}</Text>
                <Text size='md' mt={4}>
                  Lote <b>{o.lote}</b> · Turno <b>{turnoLabel(o.turno)}</b>
                </Text>
                <Group gap={6} mt={8} wrap='wrap'>
                  {o.sapOpDocNum && <Badge variant='outline' size='md'>OP {o.sapOpDocNum}</Badge>}
                  {o.area && <Badge variant='outline' color='gray' size='md'>{o.area}</Badge>}
                  <Badge variant='light' color='blue' size='md'>{o.registros} registros</Badge>
                  {!company.canManage && !o.soyOperario && <Badge variant='light' color='yellow' size='md'>Solo consulta</Badge>}
                </Group>
                <Text size='sm' c='dimmed' mt={8}>
                  Abierta {haceCuanto(o.abiertaEn)} por {o.abiertaPor}
                </Text>
              </Card>
            </UnstyledButton>
          ))}
        </SimpleGrid>
      )}

      <Title order={2} size='h3' mt='md'>
        Cerradas (últimos {OT_DIAS_CERRADAS} días) <Badge variant='light' color='gray' size='lg' ml={6}>{cerradas.length}</Badge>
      </Title>
      {cerradas.length === 0 ? (
        <Text c='dimmed'>Sin bitácoras cerradas{buscar ? ' que coincidan' : ''}.</Text>
      ) : desktop ? (
        <Card withBorder radius='md' p={0}>
          <Table striped highlightOnHover verticalSpacing='sm' data-testid='ot-cerradas'>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Bitácora</Table.Th>
                <Table.Th>Producto</Table.Th>
                <Table.Th>Lote</Table.Th>
                <Table.Th>Turno</Table.Th>
                <Table.Th>OP</Table.Th>
                <Table.Th>Cerrada</Table.Th>
                <Table.Th>Registros</Table.Th>
                <Table.Th>Estado</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {cerradas.map((o) => (
                <Table.Tr key={o.id} onClick={() => ir(o)} style={{ cursor: 'pointer' }}>
                  <Table.Td fw={600}>
                    {codigoOt(o.consecutivo)} <BadgePlanta planta={o.planta} size='md' />
                  </Table.Td>
                  <Table.Td>{o.producto}</Table.Td>
                  <Table.Td>{o.lote}</Table.Td>
                  <Table.Td>{turnoLabel(o.turno)}</Table.Td>
                  <Table.Td>{o.sapOpDocNum ?? '—'}</Table.Td>
                  <Table.Td>{fmtFechaHora(o.cerradaEn)}</Table.Td>
                  <Table.Td>{o.registros}</Table.Td>
                  <Table.Td>
                    <Badge color={o.verificada ? 'blue' : 'yellow'} variant='light'>{estadoVistos(o)}</Badge>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Card>
      ) : (
        <Stack gap='sm' data-testid='ot-cerradas'>
          {cerradas.map((o) => (
            <UnstyledButton key={o.id} onClick={() => ir(o)} style={{ display: 'block', width: '100%' }}>
              <Card withBorder radius='md' p='md'>
                <Group justify='space-between' wrap='nowrap'>
                  <Text fw={700}>{codigoOt(o.consecutivo)}</Text>
                  <Badge color={o.verificada ? 'blue' : 'yellow'} variant='light'>{estadoVistos(o)}</Badge>
                </Group>
                <Text fw={500} lineClamp={2}>{o.producto}</Text>
                <Text size='sm'>
                  Lote {o.lote} · {turnoLabel(o.turno)} · {o.registros} registros
                </Text>
                <Text size='sm' c='dimmed'>Cerrada {fmtFechaHora(o.cerradaEn)}</Text>
              </Card>
            </UnstyledButton>
          ))}
        </Stack>
      )}

      {conBarra && (
        <Box pos='fixed' bottom='var(--phone-tab-bar-h, 0px)' left={0} right={0} p='md' bg='var(--mantine-color-body)' style={{ borderTop: '1px solid var(--mantine-color-default-border)', zIndex: 150 }}>
          <Group grow gap='sm'>
            {company.canManage && (
              <Button variant='default' size='md' {...phoneBarButton()} component={Link} href={otHref(`${OT_BASE_URL}/gestion`, company.idCompany)} leftSection={<IconSettings size={18} />}>
                Catálogo
              </Button>
            )}
            {puedeAbrir && (
              <Button size='md' {...phoneBarButton()} leftSection={<IconPlus size={18} />} onClick={() => setNueva(true)} data-testid='ot-nueva'>
                Nueva bitácora
              </Button>
            )}
          </Group>
        </Box>
      )}

      {puedeAbrir && (
        <NuevaOrdenModal
          opened={nueva}
          onClose={() => setNueva(false)}
          idCompany={company.idCompany}
          onCreated={(o) => {
            setNueva(false);
            const msg = `Bitácora ${codigoOt(o.consecutivo)} abierta.`;
            setCreada(msg);
            toast.success(msg);
            router.push(otHref(`${OT_BASE_URL}/${o.id}`, company.idCompany));
          }}
        />
      )}
    </Stack>
  );
}
