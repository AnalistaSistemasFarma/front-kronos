'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  Radio,
  Group,
  Loader,
  Modal,
  ScrollArea,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { useDebouncedValue, useMediaQuery } from '@mantine/hooks';
import { IconAlertTriangle, IconSearch, IconX } from '@tabler/icons-react';
import {
  isOtTipoPersonal,
  OT_LIMITS,
  OT_PLANTA_COLOR,
  OT_PLANTA_LABEL,
  OT_PLANTAS,
  OT_TIPO_PERSONAL_COLOR,
  OT_TIPO_PERSONAL_LABEL,
  OT_TIPO_PERSONAL_PLURAL,
  OT_TIPOS_PERSONAL,
  OT_TURNO_HORARIO,
  OT_TURNO_LABEL,
  OT_TURNO_NOMBRE,
  OT_TURNOS,
  type OtPlanta,
  type OtTipoPersonal,
  type OtTurno,
} from '../../lib/bitacora-proceso/constants';
import { OT_SAP_OP_ESTADO_LABEL, opPorNumero, type SapOpSnapshot } from '../../lib/bitacora-proceso/rules';
import { fmtFecha, otSend, useOtFetch } from './otClient';
import { phoneBarButton } from '@/lib/phone-bar-button';

/**
 * «Nueva bitácora» (solo supervisor, «desde afuera»). Hora inicio = la del servidor al abrir.
 * Reunión con Farmalógica del 2026-10-14: los OPERARIOS no tienen usuario (A1: se
 * eligen del maestro de la empresa), el ÁREA sale del catálogo (A5: precargada si
 * hay una sola). B1 (2026-10-15): se designa el JEFE DE PRODUCCIÓN (usuario de SynerLink).
 * El INSPECTOR salió del flujo el 2026-11-24 (reunión de mejoras con Farmalógica). B5: la OP
 * (opcional) se busca entre las PLANIFICADAS y LIBERADAS; al escribir su número exacto
 * se elige sola y completa producto, código y lote.
 * Diseño para CELULAR primero: modal a pantalla completa en el celular, campos de
 * 16 px (sin zoom de iOS), turno con botones grandes, listas con casillas u opciones
 * (sin combobox: en el celular la lista de un Select se cierra sola, ver
 * gotcha-select-mantine-movil) y la OP de SAP con búsqueda + resultados tocables. La OP es OPCIONAL.
 */
interface Usuario {
  id: string;
  name: string;
  email: string;
}

interface OperadorMaestro {
  id_operador: number;
  nombre: string;
  documento: string | null;
  /** OPERARIO | MANTENIMIENTO | INSPECTOR (2026-11-26). */
  tipo?: string;
}

const tipoDe = (u: OperadorMaestro): OtTipoPersonal => (isOtTipoPersonal(u.tipo) ? u.tipo : 'OPERARIO');

interface AreaCatalogo {
  id_area: number;
  nombre: string;
}

export default function NuevaOrdenModal({
  opened,
  onClose,
  idCompany,
  onCreated,
}: {
  opened: boolean;
  onClose: () => void;
  idCompany: number;
  onCreated: (orden: { id: number; consecutivo: number }) => void;
}) {
  const mobile = useMediaQuery('(max-width: 48em)') ?? false;
  // Solo los ASIGNADOS a cada rol en la empresa (Catálogo → Responsables, 2026-10-16).
  const jefes = useOtFetch<{ responsables: Usuario[] }>(opened ? `/api/bitacora-proceso/responsables?company=${idCompany}&rol=JEFE_PROD` : null);
  const maestro = useOtFetch<{ operadores: OperadorMaestro[] }>(opened ? `/api/bitacora-proceso/operadores?company=${idCompany}` : null);
  const areasCat = useOtFetch<{ areas: AreaCatalogo[] }>(opened ? `/api/bitacora-proceso/areas?company=${idCompany}` : null);

  const [sapOp, setSapOp] = useState<SapOpSnapshot | null>(null);
  const [opQuery, setOpQuery] = useState('');
  const [opDebounced] = useDebouncedValue(opQuery.trim(), 400);
  const [ops, setOps] = useState<SapOpSnapshot[]>([]);
  const [opBusy, setOpBusy] = useState(false);
  const [opError, setOpError] = useState<string | null>(null);

  const [producto, setProducto] = useState('');
  const [itemCode, setItemCode] = useState<string | null>(null);
  const [lote, setLote] = useState('');
  const [turno, setTurno] = useState<OtTurno | ''>('');
  const [idArea, setIdArea] = useState<string | null>(null);
  const [operarios, setOperarios] = useState<string[]>([]);
  const [filtroOp, setFiltroOp] = useState('');
  const [tipoFiltro, setTipoFiltro] = useState<OtTipoPersonal | 'TODOS'>('TODOS');
  const [planta, setPlanta] = useState<OtPlanta | null>(null);
  const [jefe, setJefe] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setSapOp(null);
    setOpQuery('');
    setOps([]);
    setOpError(null);
    setProducto('');
    setItemCode(null);
    setLote('');
    setTurno('');
    setPlanta(null);
    setTipoFiltro('TODOS');
    setIdArea(null);
    setOperarios([]);
    setFiltroOp('');
    setJefe(null);
    setError(null);
  }, [opened]);

  // A5: si la empresa tiene una sola área activa, viene seleccionada.
  const areas = areasCat.data?.areas ?? [];
  useEffect(() => {
    if (opened && areas.length === 1) setIdArea(String(areas[0].id_area));
  }, [opened, areas]);

  useEffect(() => {
    if (!opened || sapOp || opDebounced.length < 2) {
      setOps([]);
      return;
    }
    let activo = true;
    setOpBusy(true);
    setOpError(null);
    fetch(`/api/bitacora-proceso/sap-op?company=${idCompany}&q=${encodeURIComponent(opDebounced)}`, { cache: 'no-store' })
      .then(async (res) => {
        const body = (await res.json().catch(() => ({}))) as { ops?: SapOpSnapshot[]; error?: string };
        if (!res.ok) throw new Error(body.error || `Error ${res.status}`);
        if (!activo) return;
        const lista = body.ops ?? [];
        // B5: número exacto de OP → se elige sola y completa producto, código y lote.
        const exacta = opPorNumero(opDebounced, lista);
        if (exacta) elegirOp(exacta);
        else setOps(lista);
      })
      .catch((e: unknown) => {
        if (activo) setOpError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (activo) setOpBusy(false);
      });
    return () => {
      activo = false;
    };
  }, [opDebounced, opened, sapOp, idCompany]);

  function elegirOp(op: SapOpSnapshot) {
    setSapOp(op);
    setProducto(op.ProductDescription ?? op.ItemNo ?? '');
    setItemCode(op.ItemNo);
    if (op.U_Cod_Lote) setLote(op.U_Cod_Lote);
    setOps([]);
  }
  const quitarOp = () => {
    setSapOp(null);
    setItemCode(null);
  };

  const lista = useMemo(() => {
    const all = maestro.data?.operadores ?? [];
    const f = filtroOp.trim().toLowerCase();
    const porTipo = tipoFiltro === 'TODOS' ? all : all.filter((u) => tipoDe(u) === tipoFiltro);
    const filtrados = f ? porTipo.filter((u) => u.nombre.toLowerCase().includes(f) || (u.documento ?? '').toLowerCase().includes(f)) : porTipo;
    // Los ya elegidos siempre arriba, para verlos sin buscar.
    const elegido = (u: OperadorMaestro) => operarios.includes(String(u.id_operador));
    return [...filtrados.filter(elegido), ...filtrados.filter((u) => !elegido(u))];
  }, [maestro.data, filtroOp, operarios, tipoFiltro]);

  const faltantes = [
    !producto.trim() && 'producto',
    !lote.trim() && 'lote',
    !planta && 'planta',
    !turno && 'turno',
    areas.length > 0 && !idArea && 'área',
    operarios.length === 0 && 'al menos un operario',
    !jefe && 'jefe de producción',
  ].filter(Boolean);

  const submit = async () => {
    if (faltantes.length) {
      setError(`Complete: ${faltantes.join(', ')}.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await otSend<{ orden: { id: number; consecutivo: number } }>('/api/bitacora-proceso', 'POST', {
        company: idCompany,
        producto,
        itemCode,
        lote,
        turno,
        planta,
        idArea: idArea ? Number(idArea) : null,
        operadores: operarios.map(Number),
        jefeProduccion: jefe,
        sapOp,
      });
      onCreated(res.orden);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={<Text fw={700} size='lg'>Nueva bitácora</Text>}
      fullScreen={mobile}
      size='lg'
      radius={mobile ? 0 : 'md'}
      closeOnClickOutside={!busy}
      data-testid='ot-nueva-modal'
    >
      <Stack gap='md' pb={mobile ? 96 : 0}>
        {error && (
          <Alert color='red' icon={<IconAlertTriangle size={18} />} withCloseButton onClose={() => setError(null)} data-testid='ot-nueva-error'>
            {error}
          </Alert>
        )}

        <Box>
          <Text fw={600} size='md' mb={4}>
            Orden de producción de SAP <Text span c='dimmed' fw={400}>(opcional)</Text>
          </Text>
          {sapOp ? (
            <Card withBorder radius='md' p='sm' data-testid='ot-op-elegida'>
              <Group justify='space-between' wrap='nowrap' align='flex-start'>
                <div style={{ minWidth: 0 }}>
                  <Group gap={6}>
                    <Text fw={700}>OP {sapOp.DocumentNumber}</Text>
                    {sapOp.ProductionOrderStatus && <Badge variant='light' color={sapOp.ProductionOrderStatus === 'boposPlanned' ? 'yellow' : 'green'}>{OT_SAP_OP_ESTADO_LABEL[sapOp.ProductionOrderStatus] ?? sapOp.ProductionOrderStatus}</Badge>}
                  </Group>
                  <Text size='sm'>{sapOp.ItemNo} · {sapOp.ProductDescription}</Text>
                  <Text size='sm' c='dimmed'>
                    Lote {sapOp.U_Cod_Lote ?? '—'} · Vence {fmtFecha(sapOp.U_FecVen_lote)} · Bodega {sapOp.Warehouse ?? '—'}
                  </Text>
                </div>
                <ActionIcon variant='subtle' color='gray' size='xl' onClick={quitarOp} aria-label='Quitar la OP' title='Quitar la OP' data-testid='ot-op-quitar'>
                  <IconX size={20} />
                </ActionIcon>
              </Group>
            </Card>
          ) : (
            <Stack gap={6}>
              <TextInput
                size='md'
                placeholder='Buscar por número de OP, artículo, producto o lote'
                leftSection={<IconSearch size={18} />}
                rightSection={opBusy ? <Loader size='xs' /> : null}
                value={opQuery}
                onChange={(e) => setOpQuery(e.currentTarget.value)}
                data-testid='ot-op-buscar'
              />
              <Text size='xs' c='dimmed'>OP planificadas o liberadas. Escriba el número de la OP para traer el producto y el lote. Consulta de solo lectura: no se modifica nada en SAP.</Text>
              {opError && (
                <Alert color='yellow' icon={<IconAlertTriangle size={16} />}>
                  {opError}
                </Alert>
              )}
              {ops.length > 0 && (
                <Stack gap={6} data-testid='ot-op-resultados'>
                  {ops.map((op) => (
                    <UnstyledButton key={op.AbsoluteEntry} onClick={() => elegirOp(op)} style={{ display: 'block', width: '100%' }}>
                      <Card withBorder radius='md' p='sm' mih={64}>
                        <Group gap={6} wrap='nowrap'>
                          <Text fw={600}>OP {op.DocumentNumber} · {op.ItemNo}</Text>
                          {op.ProductionOrderStatus && <Badge variant='light' color={op.ProductionOrderStatus === 'boposPlanned' ? 'yellow' : 'green'}>{OT_SAP_OP_ESTADO_LABEL[op.ProductionOrderStatus] ?? op.ProductionOrderStatus}</Badge>}
                        </Group>
                        <Text size='sm'>{op.ProductDescription}</Text>
                        <Text size='sm' c='dimmed'>
                          Lote {op.U_Cod_Lote ?? '—'} · {op.Warehouse ?? ''}
                        </Text>
                      </Card>
                    </UnstyledButton>
                  ))}
                </Stack>
              )}
              {!opBusy && !opError && opDebounced.length >= 2 && ops.length === 0 && (
                <Text size='sm' c='dimmed'>Sin OP planificadas o liberadas que coincidan. Puede escribir el producto y el lote a mano.</Text>
              )}
            </Stack>
          )}
        </Box>

        <TextInput
          size='md'
          label='Producto'
          required
          maxLength={OT_LIMITS.producto}
          value={producto}
          onChange={(e) => setProducto(e.currentTarget.value)}
          data-testid='ot-producto'
        />
        <TextInput
          size='md'
          label='Lote'
          required
          maxLength={OT_LIMITS.lote}
          value={lote}
          onChange={(e) => setLote(e.currentTarget.value)}
          data-testid='ot-lote'
        />
        <Box>
          <Text fw={500} size='md' mb={4}>
            Planta <Text span c='red'>*</Text>
          </Text>
          <Text size='xs' c='dimmed' mb={6}>Con color, para no registrar en la bitácora de la otra planta.</Text>
          <SimpleGrid cols={2} spacing='sm' data-testid='ot-planta'>
            {OT_PLANTAS.map((p) => (
              <Button
                key={p}
                size='lg'
                h={56}
                color={OT_PLANTA_COLOR[p]}
                variant={planta === p ? 'filled' : 'light'}
                onClick={() => setPlanta(p)}
                data-testid={`ot-planta-${p}`}
                aria-pressed={planta === p}
              >
                {OT_PLANTA_LABEL[p]}
              </Button>
            ))}
          </SimpleGrid>
        </Box>
        <Box>
          <Text fw={500} size='md' mb={4}>
            Turno <Text span c='red'>*</Text>
          </Text>
          <SegmentedControl
            fullWidth
            size='lg'
            value={turno}
            onChange={(v) => setTurno(v as OtTurno)}
            data={OT_TURNOS.map((t) => ({
              value: t,
              label: (
                <Box component='span' display='block' lh={1.2} aria-label={OT_TURNO_LABEL[t]}>
                  <Text span fw={600} display='block'>{OT_TURNO_NOMBRE[t]}</Text>
                  <Text span size='sm' display='block'>{OT_TURNO_HORARIO[t]}</Text>
                </Box>
              ),
            }))}
            data-testid='ot-turno'
          />
        </Box>
        <Box>
          <Text fw={500} size='md' mb={4}>
            Área {areas.length > 0 && <Text span c='red'>*</Text>}
          </Text>
          {areasCat.loading ? (
            <Loader size='sm' />
          ) : areasCat.error ? (
            <Alert color='red'>{areasCat.error}</Alert>
          ) : areas.length === 0 ? (
            <Text size='sm' c='dimmed'>La empresa no tiene áreas en el catálogo: la bitácora queda sin área.</Text>
          ) : (
            <Radio.Group value={idArea} onChange={setIdArea}>
              <Stack gap={6} data-testid='ot-area'>
                {areas.map((a) => (
                  <Radio.Card key={a.id_area} value={String(a.id_area)} radius='md' p='sm' withBorder>
                    <Group wrap='nowrap' gap='sm' mih={40}>
                      <Radio.Indicator size='md' />
                      <Text fw={500}>{a.nombre}</Text>
                    </Group>
                  </Radio.Card>
                ))}
              </Stack>
            </Radio.Group>
          )}
        </Box>

        <Box>
          <Group justify='space-between' mb={4}>
            <Text fw={500} size='md'>
              Personal del turno <Text span c='red'>*</Text>
            </Text>
            <Badge variant='light' size='lg'>{operarios.length === 1 ? '1 seleccionado' : `${operarios.length} seleccionados`}</Badge>
          </Group>
          <Text size='xs' c='dimmed' mb={6}>
            Operarios, mantenimiento e inspectores de calidad. No tienen usuario: en la tablet cada uno toca su nombre y la actividad. Se administran en el catálogo (Operarios).
          </Text>
          <SegmentedControl
            fullWidth
            size='sm'
            mb={6}
            value={tipoFiltro}
            onChange={(v) => setTipoFiltro(v as OtTipoPersonal | 'TODOS')}
            data={[{ value: 'TODOS', label: 'Todos' }, ...OT_TIPOS_PERSONAL.map((t) => ({ value: t, label: OT_TIPO_PERSONAL_PLURAL[t] }))]}
            data-testid='ot-operarios-tipo'
          />
          <TextInput
            size='md'
            placeholder='Buscar operario'
            leftSection={<IconSearch size={18} />}
            value={filtroOp}
            onChange={(e) => setFiltroOp(e.currentTarget.value)}
            mb={6}
            data-testid='ot-operarios-buscar'
          />
          {maestro.loading ? (
            <Loader size='sm' />
          ) : maestro.error ? (
            <Alert color='red'>{maestro.error}</Alert>
          ) : (maestro.data?.operadores ?? []).length === 0 ? (
            <Alert color='yellow' icon={<IconAlertTriangle size={16} />}>
              No hay operarios activos en el maestro. Agréguelos en el catálogo (Operarios) antes de abrir la bitácora.
            </Alert>
          ) : (
            <ScrollArea.Autosize mah={mobile ? 320 : 260} type='auto' offsetScrollbars>
              <Checkbox.Group value={operarios} onChange={setOperarios}>
                <Stack gap={6} data-testid='ot-operarios'>
                  {lista.map((u) => (
                    <Checkbox.Card key={u.id_operador} value={String(u.id_operador)} radius='md' p='sm' withBorder>
                      <Group wrap='nowrap' gap='sm' mih={40}>
                        <Checkbox.Indicator size='md' />
                        <div style={{ minWidth: 0 }}>
                          <Group gap={6} wrap='nowrap'>
                            <Text fw={500} truncate>{u.nombre}</Text>
                            {tipoDe(u) !== 'OPERARIO' && (
                              <Badge size='sm' variant='light' color={OT_TIPO_PERSONAL_COLOR[tipoDe(u)]} style={{ flexShrink: 0 }}>
                                {OT_TIPO_PERSONAL_LABEL[tipoDe(u)]}
                              </Badge>
                            )}
                          </Group>
                          {u.documento && <Text size='xs' c='dimmed' truncate>Doc. {u.documento}</Text>}
                        </div>
                      </Group>
                    </Checkbox.Card>
                  ))}
                  {lista.length === 0 && <Text size='sm' c='dimmed'>Sin coincidencias.</Text>}
                </Stack>
              </Checkbox.Group>
            </ScrollArea.Autosize>
          )}
        </Box>

        <PersonaPicker
          titulo='Jefe de producción'
          descripcion='Puede ser usted mismo. El jefe designado también puede cerrar; si cierra el supervisor, el jefe da el último visto bueno.'
          usuarios={jefes.data?.responsables ?? null}
          vacio='No hay jefes de producción asignados en esta empresa. Asígnelos en Catálogo → Responsables.'
          value={jefe}
          onChange={setJefe}
          mobile={mobile}
          testId='ot-jefe'
        />

        <Box
          pos={mobile ? 'fixed' : 'static'}
          bottom={0}
          left={0}
          right={0}
          p={mobile ? 'md' : 0}
          bg='var(--mantine-color-body)'
          style={mobile ? { borderTop: '1px solid var(--mantine-color-default-border)', zIndex: 2 } : undefined}
        >
          <Group grow={mobile} justify='flex-end' gap='sm'>
            <Button variant='default' size='lg' {...phoneBarButton(mobile)} onClick={onClose} disabled={busy}>
              Cancelar
            </Button>
            <Button size='lg' {...phoneBarButton(mobile)} onClick={submit} loading={busy} data-testid='ot-abrir'>
              Abrir bitácora
            </Button>
          </Group>
        </Box>
      </Stack>
    </Modal>
  );
}

/** Lista de personas (las asignadas al rol en la empresa) con búsqueda; sin combobox (celular). */
function PersonaPicker({
  titulo,
  descripcion,
  usuarios,
  vacio,
  value,
  onChange,
  excluir,
  mobile,
  testId,
}: {
  titulo: string;
  descripcion: string;
  usuarios: Usuario[] | null;
  /** Texto cuando nadie tiene el rol. */
  vacio: string;
  value: string | null;
  onChange: (v: string | null) => void;
  /** Persona que no se ofrece (opcional). */
  excluir?: string | null;
  mobile: boolean;
  testId: string;
}) {
  const [filtro, setFiltro] = useState('');
  const lista = useMemo(() => {
    const all = (usuarios ?? []).filter((u) => u.id !== excluir);
    const f = filtro.trim().toLowerCase();
    const filtrados = f ? all.filter((u) => u.name.toLowerCase().includes(f) || u.email.toLowerCase().includes(f)) : all;
    return [...filtrados.filter((u) => u.id === value), ...filtrados.filter((u) => u.id !== value)];
  }, [usuarios, filtro, value, excluir]);
  return (
    <Box>
      <Text fw={500} size='md' mb={4}>
        {titulo} <Text span c='red'>*</Text>
      </Text>
      <Text size='xs' c='dimmed' mb={6}>{descripcion}</Text>
      <TextInput size='md' placeholder='Buscar persona' leftSection={<IconSearch size={18} />} value={filtro} onChange={(e) => setFiltro(e.currentTarget.value)} mb={6} data-testid={`${testId}-buscar`} />
      {usuarios === null ? (
        <Loader size='sm' />
      ) : (
        <ScrollArea.Autosize mah={mobile ? 260 : 200} type='auto' offsetScrollbars>
          <Radio.Group value={value} onChange={onChange}>
            <Stack gap={6} data-testid={testId}>
              {lista.map((u) => (
                <Radio.Card key={u.id} value={u.id} radius='md' p='sm' withBorder>
                  <Group wrap='nowrap' gap='sm' mih={40}>
                    <Radio.Indicator size='md' />
                    <div style={{ minWidth: 0 }}>
                      <Text fw={500} truncate>{u.name}</Text>
                      <Text size='xs' c='dimmed' truncate>{u.email}</Text>
                    </div>
                  </Group>
                </Radio.Card>
              ))}
              {lista.length === 0 && (
                <Text size='sm' c='dimmed' data-testid={`${testId}-vacio`}>
                  {(usuarios ?? []).length === 0 ? vacio : 'Sin coincidencias.'}
                </Text>
              )}
            </Stack>
          </Radio.Group>
        </ScrollArea.Autosize>
      )}
    </Box>
  );
}
