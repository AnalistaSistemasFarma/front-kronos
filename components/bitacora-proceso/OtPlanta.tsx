'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Anchor,
  Badge,
  Box,
  Breadcrumbs,
  Button,
  Card,
  Checkbox,
  Collapse,
  Group,
  Loader,
  Modal,
  Paper,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
  IconAlertTriangle,
  IconArrowBackUp,
  IconCheck,
  IconChevronRight,
  IconHandClick,
  IconLock,
  IconMessagePlus,
  IconPrinter,
  IconSquare,
  IconSquareCheck,
  IconUserCircle,
  IconUserPlus,
} from '@tabler/icons-react';
import toast from 'react-hot-toast';
import {
  isOtPlanta,
  isOtTipoPersonal,
  OT_BASE_URL,
  OT_INSPECTOR_LABEL,
  OT_NOTA_MAX,
  OT_NOTA_MIN,
  OT_PLANTA_COLOR,
  OT_PLANTA_LABEL,
  OT_PLANTAS,
  OT_TIPO_PERSONAL_COLOR,
  OT_TIPO_PERSONAL_LABEL,
  OT_TIPO_PERSONAL_PLURAL,
  OT_TIPOS_PERSONAL,
  OT_JEFE_PRODUCCION_LABEL,
  OT_LIMITS,
  OT_METODO_LABEL,
  OT_NOTA_CIERRE_JEFE,
  OT_ROL_APERTURA_CIERRE,
  OT_ROL_LABEL,
  OT_SIGNIFICADO_CIERRE_JEFE,
  otPictograma,
  type OtFirmaRol,
} from '../../lib/bitacora-proceso/constants';
import type { OrdenDetalle } from '../../lib/bitacora-proceso/db';
import type { OtCompanyAccess } from '../../lib/bitacora-proceso/rules';
import { OtIconoActividad } from './otIconos';
import OtRelojServidor from './OtRelojServidor';
import ConfirmacionBitacoraModal, { type Confirmante, type DatosConfirmacion } from './ConfirmacionBitacoraModal';
import { codigoOt, fmtFechaHora, fmtFechaHoraSeg, fmtHora, otHref, otSend, turnoLabel, useOtFetch } from './otClient';
import { phoneBarButton } from '@/lib/phone-bar-button';

/**
 * Pantalla de planta (tablet). Reunión con Farmalógica del 2026-10-14:
 *   - A2: registro de DOS TOQUES y sin teclado: 1) el operario toca SU NOMBRE
 *     (operarios programados por el supervisor, sin usuario de SynerLink);
 *     2) toca la ACTIVIDAD y queda registrada con la hora del servidor. La
 *     observación es opcional (botón aparte, antes de tocar la actividad).
 *   - Tras cada registro se vuelve al paso 1, para que el siguiente operario se
 *     identifique (la tablet la comparten varios).
 *   - B2/B3 (2026-10-15): cuatro VISTOS BUENOS (operario → supervisor, que cierra →
 *     inspector → jefe de producción) con «Sí, confirmo»: sin contraseña desde la
 *     sesión propia, o con el PIN personal desde la cuenta compartida de la tablet.
 * Celular/tablet primero: encabezado fijo, botones de 72-80 px (con guantes),
 * aviso del resultado arriba y en color. Los registros NO se editan ni se borran.
 */
interface Actividad {
  id_actividad: number;
  nombre: string;
  icono: string | null;
  /** Actividad de TEXTO LIBRE (2026-10-17): pide un texto obligatorio antes de registrar. */
  texto_libre?: boolean;
}

interface OperadorMaestro {
  id_operador: number;
  nombre: string;
}

type Confirmar = OtFirmaRol | null;

/** Texto del botón de cada visto bueno. */
const BOTON_VISTO: Record<OtFirmaRol, string> = {
  OPERARIO: 'Visto bueno del operario',
  SUPERVISOR: 'Cerrar bitácora',
  INSPECTOR: 'Visto bueno del inspector',
  JEFE_PROD: 'Visto bueno del jefe',
};

export default function OtPlanta({ company, idOrden }: { company: OtCompanyAccess; idOrden: number }) {
  const mobile = useMediaQuery('(max-width: 48em)') ?? false;
  const detalle = useOtFetch<{ orden: OrdenDetalle; ahoraServidor?: string }>(`/api/bitacora-proceso/${idOrden}?company=${company.idCompany}`, 20_000);
  const acts = useOtFetch<{ actividades: Actividad[] }>(`/api/bitacora-proceso/actividades?company=${company.idCompany}`);
  const [operador, setOperador] = useState<{ id: number; nombre: string } | null>(null);
  const [conObs, setConObs] = useState(false);
  const [obs, setObs] = useState('');
  const [busy, setBusy] = useState<number | null>(null);
  const [aviso, setAviso] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmar, setConfirmar] = useState<Confirmar>(null);
  const supervisores = useOtFetch<{ supervisores: Confirmante[] }>(confirmar === 'SUPERVISOR' ? `/api/bitacora-proceso/supervisores?company=${company.idCompany}` : null);
  const [agregar, setAgregar] = useState(false);
  // Nota de corrección (2026-11-26): registro al que se le está escribiendo una nota.
  const [notaPara, setNotaPara] = useState<{ id: string; actividad: string; hora: string } | null>(null);
  const [notaTexto, setNotaTexto] = useState('');
  const [notaBusy, setNotaBusy] = useState(false);
  // Planta (2026-11-26): asignarla a las bitácoras vivas sin planta, o corregirla mientras está abierta.
  const [cambiandoPlanta, setCambiandoPlanta] = useState(false);
  const [plantaBusy, setPlantaBusy] = useState(false);
  /** Actividad de texto libre que espera su texto (modal). */
  const [textoPara, setTextoPara] = useState<Actividad | null>(null);
  const [texto, setTexto] = useState('');

  const o = detalle.data?.orden;
  const conOperadores = (o?.operadores.length ?? 0) > 0;

  const arriba = () => {
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  /** Segundo toque: registra la actividad para el operario elegido (o sin operario en bitácoras anteriores). */
  const registrar = async (a: Actividad, textoLibre?: string) => {
    if (!o || busy !== null) return;
    if (conOperadores && !operador) return;
    // Actividad de texto libre: primero se pide el texto (obligatorio).
    if (a.texto_libre && textoLibre === undefined) {
      setTexto('');
      setTextoPara(a);
      return;
    }
    setBusy(a.id_actividad);
    try {
      const r = await otSend<{ registro: { registradoEn: string; actividad: string; operador: string | null } }>(
        `/api/bitacora-proceso/${o.id}/registros?company=${company.idCompany}`,
        'POST',
        a.texto_libre
          ? { id_actividad: a.id_actividad, id_operador: operador?.id, texto: textoLibre }
          : { id_actividad: a.id_actividad, id_operador: operador?.id, observacion: obs.trim() || undefined }
      );
      setTextoPara(null);
      setTexto('');
      const quien = r.registro.operador ? ` — ${r.registro.operador}` : '';
      const text = `Registrado: ${r.registro.actividad}${quien} a las ${fmtHora(r.registro.registradoEn)}.`;
      setAviso({ ok: true, text });
      toast.success(text);
      setOperador(null);
      setObs('');
      setConObs(false);
      await detalle.reload(true);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setAviso({ ok: false, text: `No se registró: ${msg}` });
      toast.error(msg);
      await detalle.reload(true);
    } finally {
      setBusy(null);
      arriba();
    }
  };

  /** Visto bueno (B2/B3). Lanza el error para que el modal lo muestre arriba. */
  const confirmarBitacora = async ({ persona, operador: idOperador, pin, observacion }: DatosConfirmacion) => {
    if (!o || !confirmar) return;
    const rol = confirmar;
    const r = await otSend<{ firmante?: string; siguiente?: OtFirmaRol | null }>(`/api/bitacora-proceso/${o.id}/confirmar?company=${company.idCompany}`, 'POST', {
      rol,
      confirmo: true,
      ...(persona ? { persona } : {}),
      ...(idOperador ? { operador: idOperador } : {}),
      ...(pin ? { pin } : {}),
      ...(rol === 'SUPERVISOR' && observacion ? { observacion } : {}),
    });
    const quien = r.firmante ?? '';
    const sig = r.siguiente ? ` Sigue: ${OT_ROL_LABEL[r.siguiente].toLowerCase()} (se le avisó).` : ' Ya tiene todos sus vistos buenos.';
    const text =
      rol === 'SUPERVISOR'
        ? `Bitácora ${codigoOt(o.consecutivo)} cerrada (Cerró: ${quien}). Ya no admite registros.${sig}`
        : `Visto bueno del ${OT_ROL_LABEL[rol].toLowerCase()} registrado (${quien}).${sig}`;
    setConfirmar(null);
    setAviso({ ok: true, text });
    toast.success(text);
    await detalle.reload(true);
    arriba();
  };

  const personasConfirman = useMemo<Confirmante[]>(() => {
    if (!o) return [];
    if (confirmar === 'INSPECTOR') return o.inspector ? [o.inspector] : [];
    if (confirmar === 'JEFE_PROD') return o.jefe ? [o.jefe] : [];
    if (confirmar === 'OPERARIO') return [];
    // CIERRE (R3, 2026-10-17): los supervisores asignados y el JEFE DE PRODUCCIÓN designado
    // en esta bitácora. El inspector nunca cierra (segregación); el servidor lo vuelve a validar.
    const sup = (supervisores.data?.supervisores ?? []).filter((p) => p.id !== o.inspector?.id && p.id !== o.jefe?.id);
    return o.jefe ? [...sup, { id: o.jefe.id, name: `${o.jefe.name} (jefe de producción)` }] : sup;
  }, [o, confirmar, supervisores.data]);

  if (detalle.loading && !o) {
    return (
      <Group justify='center' mt='xl'>
        <Loader />
      </Group>
    );
  }
  if (!o) {
    return (
      <Alert color='red' icon={<IconAlertTriangle size={18} />} title='Bitácora de Proceso' data-testid='ot-detalle-error'>
        {detalle.error ?? 'No se encontró la bitácora.'}
      </Alert>
    );
  }

  const abierta = o.estado === 'ABIERTA';
  const estadoLabel = abierta ? 'Abierta' : o.completa ? 'Completa' : `Falta: ${OT_ROL_LABEL[o.siguiente ?? 'JEFE_PROD'].toLowerCase()}`;
  const estadoColor = abierta ? 'green' : o.completa ? 'blue' : 'yellow';
  const registrosDesc = [...o.registros].reverse();
  const informeHref = otHref(`${OT_BASE_URL}/${o.id}/informe`, company.idCompany);
  const paso: 1 | 2 = conOperadores && !operador ? 1 : 2;

  return (
    <Stack gap='md' pb={mobile ? 88 : 0}>
      {/* Encabezado fijo: producto, lote, OP y turno siempre a la vista. */}
      <Card
        withBorder
        shadow='sm'
        radius='md'
        p={{ base: 'sm', sm: 'md' }}
        pos='sticky'
        top={0}
        style={{ zIndex: 20, ...(isOtPlanta(o.planta) ? { borderTop: `10px solid var(--mantine-color-${OT_PLANTA_COLOR[o.planta]}-6)` } : {}) }}
        data-testid='ot-encabezado'
      >
        <Group justify='space-between' wrap='nowrap' align='center' gap='xs' mb={6}>
          <Breadcrumbs separator={<IconChevronRight size={14} />} style={{ flexWrap: 'wrap', minWidth: 0 }}>
            {!mobile && (
              <Anchor component={Link} href='/process' size='sm'>
                Procesos
              </Anchor>
            )}
            <Anchor component={Link} href={otHref(OT_BASE_URL, company.idCompany)} size='sm'>
              Bitácora de Proceso
            </Anchor>
            <Text size='sm' fw={700}>{codigoOt(o.consecutivo)}</Text>
          </Breadcrumbs>
          <Group gap={6} wrap='nowrap' style={{ flexShrink: 0 }}>
            {isOtPlanta(o.planta) && (
              <Badge color={OT_PLANTA_COLOR[o.planta]} variant='filled' size='lg' data-testid='ot-planta-badge'>
                {OT_PLANTA_LABEL[o.planta]}
              </Badge>
            )}
            <Badge color={estadoColor} variant='light' size='lg' data-testid='ot-estado'>
              {estadoLabel}
            </Badge>
          </Group>
        </Group>
        <Title order={1} size='h3' lineClamp={2}>
          {o.producto}
        </Title>
        <Text size='md' mt={2}>
          Lote <b>{o.lote}</b> · Turno <b>{turnoLabel(o.turno)}</b>
          {o.sapOpDocNum ? <> · OP <b>{o.sapOpDocNum}</b></> : null}
        </Text>
        <Text size='sm' c='dimmed'>
          Inicio <b>{fmtHora(o.abiertaEn)}</b> · Final <b>{o.cerradaEn ? fmtHora(o.cerradaEn) : '—'}</b>
          {(o.areaCatalogo ?? o.area) ? ` · ${o.areaCatalogo ?? o.area}` : ''}
        </Text>
        {abierta && <OtRelojServidor ahoraServidor={detalle.data?.ahoraServidor} />}
        {abierta && o.puedeCambiarPlanta && (!isOtPlanta(o.planta) || cambiandoPlanta) && (
          <Alert
            mt='xs'
            color={isOtPlanta(o.planta) ? 'gray' : 'yellow'}
            icon={<IconAlertTriangle size={18} />}
            title={isOtPlanta(o.planta) ? 'Corregir la planta' : 'Esta bitácora no tiene planta'}
            data-testid='ot-asignar-planta'
          >
            <Text size='sm' mb='xs'>
              {isOtPlanta(o.planta) ? 'Elija la planta correcta. Queda registrado quién la cambió y cuándo.' : 'Se abrió antes de que existiera la planta. Asígnela para que se vea con su color.'}
            </Text>
            <Group gap='sm'>
              {OT_PLANTAS.map((p) => (
                <Button
                  key={p}
                  color={OT_PLANTA_COLOR[p]}
                  variant={o.planta === p ? 'filled' : 'light'}
                  loading={plantaBusy}
                  onClick={async () => {
                    setPlantaBusy(true);
                    try {
                      await otSend(`/api/bitacora-proceso/${o.id}/planta?company=${company.idCompany}`, 'POST', { planta: p });
                      toast.success(`Bitácora asignada a ${OT_PLANTA_LABEL[p]}.`);
                      setCambiandoPlanta(false);
                      await detalle.reload(true);
                    } catch (e) {
                      toast.error(e instanceof Error ? e.message : String(e));
                    } finally {
                      setPlantaBusy(false);
                    }
                  }}
                  data-testid={`ot-asignar-planta-${p}`}
                >
                  {OT_PLANTA_LABEL[p]}
                </Button>
              ))}
              {isOtPlanta(o.planta) && (
                <Button variant='subtle' color='gray' onClick={() => setCambiandoPlanta(false)} disabled={plantaBusy}>
                  Cancelar
                </Button>
              )}
            </Group>
          </Alert>
        )}
        {abierta && o.puedeCambiarPlanta && isOtPlanta(o.planta) && !cambiandoPlanta && (
          <Group gap={6} mt={4}>
            <Button size='compact-xs' variant='subtle' color='gray' onClick={() => setCambiandoPlanta(true)} data-testid='ot-cambiar-planta'>
              Cambiar planta
            </Button>
            {o.plantaAsignada && (
              <Text size='xs' c='dimmed'>Asignada por {o.plantaAsignada.por} · {fmtFechaHora(o.plantaAsignada.en)}</Text>
            )}
          </Group>
        )}
      </Card>

      {aviso && (
        <Alert
          color={aviso.ok ? 'green' : 'red'}
          icon={aviso.ok ? <IconCheck size={20} /> : <IconAlertTriangle size={20} />}
          withCloseButton
          onClose={() => setAviso(null)}
          styles={{ message: { fontSize: 'var(--mantine-font-size-md)' } }}
          data-testid='ot-aviso'
        >
          {aviso.text}
        </Alert>
      )}

      {!abierta && (
        <Alert color='gray' icon={<IconLock size={18} />} title='Bitácora cerrada' data-testid='ot-cerrada'>
          Cerrada el {fmtFechaHora(o.cerradaEn)} por {o.cierre ? `${o.cierre.nombre} (${OT_ROL_APERTURA_CIERRE[o.cierre.como].toLowerCase()}, ${(OT_METODO_LABEL[o.cierre.metodo] ?? o.cierre.metodo).toLowerCase()})` : (o.cerradaPor ?? '—')}. Ya no admite registros.
          {o.cierre?.cuentaComoVistoJefe ? ` ${OT_NOTA_CIERRE_JEFE}.` : ''}
          {o.completa ? ' Tiene todos sus vistos buenos.' : o.siguiente ? ` Falta el visto bueno del ${OT_ROL_LABEL[o.siguiente].toLowerCase()}.` : ''}
          {o.observacionCierre ? ` Observación: ${o.observacionCierre}` : ''}
        </Alert>
      )}
      {abierta && !o.puedeRegistrar && (
        <Alert color='yellow' icon={<IconAlertTriangle size={18} />} data-testid='ot-no-operario'>
          Usted no figura como auxiliar ni jefe de producción de esta bitácora: puede consultarla, pero no registrar. Pida al supervisor que lo incluya.
        </Alert>
      )}

      {/* PASO 1 — ¿Quién es usted? (solo bitácoras con operarios programados) */}
      {abierta && o.puedeRegistrar && paso === 1 && (
        <Box data-testid='ot-paso-operario'>
          <Group gap={6} mb='xs'>
            <IconUserCircle size={22} />
            <Text fw={700} size='lg'>1. Toque su nombre</Text>
          </Group>
          <SimpleGrid cols={{ base: 1, xs: 2, md: 3 }} spacing='sm' data-testid='ot-operadores'>
            {o.operadores.map((p) => (
              <Button
                key={p.id}
                size='xl'
                h={76}
                variant='default'
                fullWidth
                disabled={!p.activo}
                onClick={() => {
                  setAviso(null);
                  setOperador({ id: p.id, nombre: p.nombre });
                }}
                rightSection={
                  isOtTipoPersonal(p.tipo) && p.tipo !== 'OPERARIO' ? (
                    <Badge size='sm' variant='light' color={OT_TIPO_PERSONAL_COLOR[p.tipo]}>{OT_TIPO_PERSONAL_LABEL[p.tipo]}</Badge>
                  ) : undefined
                }
                styles={{ label: { whiteSpace: 'normal', textAlign: 'center', lineHeight: 1.2 } }}
                data-testid='ot-operador'
              >
                {p.nombre}
              </Button>
            ))}
          </SimpleGrid>
        </Box>
      )}

      {/* PASO 2 — Actividad: un toque registra. */}
      {abierta && o.puedeRegistrar && paso === 2 && (
        <Box data-testid='ot-paso-actividad'>
          {operador && (
            <Paper withBorder radius='md' p='sm' mb='sm' bg='var(--mantine-color-blue-light)'>
              <Group justify='space-between' wrap='nowrap' gap='xs'>
                <Text size='lg' style={{ minWidth: 0 }}>
                  Registra: <b data-testid='ot-operador-elegido'>{operador.nombre}</b>
                </Text>
                <Button variant='default' size='md' h={48} leftSection={<IconArrowBackUp size={18} />} onClick={() => setOperador(null)} disabled={busy !== null} data-testid='ot-cambiar-operador'>
                  {mobile ? 'Cambiar' : 'No soy yo'}
                </Button>
              </Group>
            </Paper>
          )}
          <Group gap={6} mb='xs' justify='space-between' wrap='wrap'>
            <Group gap={6}>
              <IconHandClick size={20} />
              <Text fw={700} size='lg'>{conOperadores ? '2. Toque la actividad' : 'Toque la actividad que va a registrar'}</Text>
            </Group>
            <Button variant='subtle' size='md' leftSection={<IconMessagePlus size={18} />} onClick={() => setConObs((v) => !v)} data-testid='ot-obs-toggle'>
              {conObs ? 'Sin observación' : 'Agregar observación (opcional)'}
            </Button>
          </Group>
          <Collapse in={conObs}>
            <Textarea
              size='md'
              mb='sm'
              label='Observación (opcional): se guarda con la próxima actividad que toque'
              autosize
              minRows={2}
              maxRows={4}
              maxLength={OT_LIMITS.observacion}
              value={obs}
              onChange={(e) => setObs(e.currentTarget.value)}
              description={`${obs.length}/${OT_LIMITS.observacion}`}
              data-testid='ot-observacion'
            />
          </Collapse>
          {acts.error && <Alert color='red'>{acts.error}</Alert>}
          <SimpleGrid cols={{ base: 1, xs: 2, md: 3 }} spacing='sm' data-testid='ot-actividades'>
            {(acts.data?.actividades ?? []).map((a) => (
              <Button
                key={a.id_actividad}
                size='xl'
                h={80}
                variant='light'
                fullWidth
                loading={busy === a.id_actividad}
                disabled={busy !== null && busy !== a.id_actividad}
                onClick={() => registrar(a)}
                leftSection={<OtIconoActividad icono={a.icono} size={otPictograma(a.icono) ? 52 : 30} />}
                styles={{ label: { whiteSpace: 'normal', textAlign: 'center', lineHeight: 1.2 } }}
                data-testid='ot-actividad'
                data-texto-libre={a.texto_libre ? '1' : undefined}
              >
                {a.nombre}
                {a.texto_libre ? ' · texto libre' : ''}
              </Button>
            ))}
          </SimpleGrid>
          {acts.data && acts.data.actividades.length === 0 && (
            <Text c='dimmed'>No hay actividades activas en el catálogo. El supervisor debe agregarlas.</Text>
          )}
          <Text size='xs' c='dimmed' mt='xs'>
            Al tocar la actividad queda registrada con la hora del servidor. Después no se puede editar ni borrar.
          </Text>
        </Box>
      )}

      <Card withBorder radius='md' p={{ base: 'sm', sm: 'md' }}>
        <Group justify='space-between' mb='xs' wrap='wrap'>
          <Text fw={700} size='lg'>
            Cronología <Badge component='span' variant='light' ml={4}>{o.registros.length}</Badge>
          </Text>
          <Text size='xs' c='dimmed'>Hora del servidor (Colombia). Los registros no se editan ni se borran.</Text>
        </Group>
        {registrosDesc.length === 0 ? (
          <Text c='dimmed'>Aún no hay registros en esta bitácora.</Text>
        ) : (
          <Stack gap='xs' data-testid='ot-cronologia'>
            {registrosDesc.map((r) => (
              <Paper key={r.id} withBorder radius='md' p='sm' data-testid='ot-registro'>
                <Group justify='space-between' wrap='nowrap' align='flex-start' gap='xs'>
                  <div style={{ minWidth: 0 }}>
                    <Text fw={600}>{r.actividad}</Text>
                    <Text size='sm'>{r.operador ?? r.usuario}</Text>
                    {r.operador && <Text size='xs' c='dimmed'>Registró: {r.usuario}</Text>}
                    {r.observacion && (
                      <Text size='sm' mt={2} style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }} data-testid={r.textoLibre ? 'ot-registro-texto-libre' : undefined}>
                        {r.textoLibre ? <><b>Texto libre:</b> {r.observacion}</> : r.observacion}
                      </Text>
                    )}
                    {(r.notas ?? []).map((n) => (
                      <Text key={n.id} size='sm' mt={4} c='orange.9' style={{ overflowWrap: 'anywhere' }} data-testid='ot-registro-nota'>
                        <b>Nota {fmtHora(n.creadaEn)}</b> ({n.usuario}): {n.texto}
                      </Text>
                    ))}
                  </div>
                  <Stack gap={4} align='flex-end'>
                    <Text fw={700} size='md' style={{ whiteSpace: 'nowrap' }}>{fmtHora(r.registradoEn)}</Text>
                    {abierta && o.puedeRegistrar && (
                      <Button
                        size='xs'
                        variant='subtle'
                        color='orange'
                        leftSection={<IconMessagePlus size={14} />}
                        onClick={() => {
                          setNotaTexto('');
                          setNotaPara({ id: r.id, actividad: r.actividad, hora: fmtHora(r.registradoEn) });
                        }}
                        data-testid='ot-registro-nota-agregar'
                      >
                        Nota
                      </Button>
                    )}
                  </Stack>
                </Group>
              </Paper>
            ))}
          </Stack>
        )}
      </Card>

      {/* B2: los cuatro vistos buenos, en orden, con quién, cuándo y cómo. */}
      <Card withBorder radius='md' p={{ base: 'sm', sm: 'md' }} data-testid='ot-firmas'>
        <Text fw={700} size='lg' mb='xs'>Vistos buenos</Text>
        <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing='sm'>
          {o.vistos.map((v) => {
            const Icono = v.estado === 'dado' ? IconSquareCheck : IconSquare;
            return (
              <Paper key={v.rol} withBorder radius='md' p='sm' data-testid={`ot-firma-${v.rol.toLowerCase()}`} data-estado={v.estado}>
                <Group gap={8} wrap='nowrap'>
                  <Icono size={26} color={v.estado === 'dado' ? 'var(--mantine-color-green-7)' : undefined} />
                  <div>
                    <Text fw={700}>{v.rol === 'SUPERVISOR' && v.firma?.significado === OT_SIGNIFICADO_CIERRE_JEFE ? OT_ROL_LABEL.JEFE_PROD : OT_ROL_LABEL[v.rol]}</Text>
                    {v.rol === 'SUPERVISOR' && <Text size='xs' c='dimmed' fw={600}>CERRÓ</Text>}
                  </div>
                </Group>
                {v.firma ? (
                  <>
                    <Text fw={600} mt={4}>{v.firma.nombre}</Text>
                    <Text size='sm'>{fmtFechaHoraSeg(v.firma.firmadoEn)}</Text>
                    <Text size='xs' c='dimmed'>{OT_METODO_LABEL[v.firma.metodo] ?? v.firma.metodo}</Text>
                  </>
                ) : v.nota ? (
                  <Text c='dimmed' mt={4}>{v.nota}</Text>
                ) : v.estado === 'no_aplica' ? (
                  <Text c='dimmed' mt={4}>No aplica</Text>
                ) : (
                  <Text c='dimmed' mt={4}>Pendiente{v.designado ? ` — ${v.designado}` : ''}</Text>
                )}
              </Paper>
            );
          })}
        </SimpleGrid>
      </Card>

      <Card withBorder radius='md' p={{ base: 'sm', sm: 'md' }}>
        <Group justify='space-between' mb='xs' wrap='wrap'>
          <Text fw={700} size='lg'>Encabezado</Text>
          {abierta && o.puedeGestionar && conOperadores && (
            <Button variant='light' size='md' leftSection={<IconUserPlus size={18} />} onClick={() => setAgregar(true)} data-testid='ot-agregar-operadores'>
              Agregar operarios
            </Button>
          )}
        </Group>
        <SimpleGrid cols={{ base: 1, xs: 2 }} spacing='sm' verticalSpacing='xs' data-testid='ot-encabezado-campos'>
          <div>
            <Text size='xs' c='dimmed' tt='uppercase' fw={600}>Hora inicio</Text>
            <Text>{fmtFechaHora(o.abiertaEn)}</Text>
          </div>
          <div>
            <Text size='xs' c='dimmed' tt='uppercase' fw={600}>Hora final</Text>
            <Text>{o.cerradaEn ? fmtFechaHora(o.cerradaEn) : 'Abierta'}</Text>
          </div>
          <div>
            <Text size='xs' c='dimmed' tt='uppercase' fw={600}>Abrió</Text>
            <Text data-testid='ot-abrio'>{o.abiertaPor} — {OT_ROL_APERTURA_CIERRE[o.abiertaComo]}</Text>
            <Text size='xs' c='dimmed'>{fmtFechaHoraSeg(o.abiertaEn)}</Text>
          </div>
          <div>
            <Text size='xs' c='dimmed' tt='uppercase' fw={600}>Cerró</Text>
            {o.cierre ? (
              <>
                <Text data-testid='ot-cerro'>{o.cierre.nombre} — {OT_ROL_APERTURA_CIERRE[o.cierre.como]}</Text>
                <Text size='xs' c='dimmed'>{fmtFechaHoraSeg(o.cierre.en)} · {OT_METODO_LABEL[o.cierre.metodo] ?? o.cierre.metodo}</Text>
              </>
            ) : (
              <Text c='dimmed'>Pendiente (abierta)</Text>
            )}
          </div>
          {o.inspector && (
            <div>
              <Text size='xs' c='dimmed' tt='uppercase' fw={600}>{OT_INSPECTOR_LABEL}</Text>
              <Text>{o.inspector.name}</Text>
            </div>
          )}
          <div>
            <Text size='xs' c='dimmed' tt='uppercase' fw={600}>{OT_JEFE_PRODUCCION_LABEL}</Text>
            <Text>{o.jefe?.name ?? '—'}</Text>
          </div>
        </SimpleGrid>
        {o.operadores.length > 0 && (
          <>
            {OT_TIPOS_PERSONAL.map((t) => {
              const del = o.operadores.filter((p) => (isOtTipoPersonal(p.tipo) ? p.tipo : 'OPERARIO') === t);
              if (del.length === 0) return null;
              return (
                <Box key={t}>
                  <Text size='xs' c='dimmed' tt='uppercase' fw={600} mt='sm' mb={4}>{OT_TIPO_PERSONAL_PLURAL[t]}</Text>
                  <Group gap={6} wrap='wrap'>
                    {del.map((p) => (
                      <Badge key={p.id} variant='outline' size='lg' color={p.activo ? (t === 'OPERARIO' ? undefined : OT_TIPO_PERSONAL_COLOR[t]) : 'gray'} style={{ textTransform: 'none' }}>
                        {p.nombre}
                      </Badge>
                    ))}
                  </Group>
                </Box>
              );
            })}
          </>
        )}
        {o.operarios.length > 0 && (
          <>
            <Text size='xs' c='dimmed' tt='uppercase' fw={600} mt='sm' mb={4}>Auxiliares (con usuario)</Text>
            <Group gap={6} wrap='wrap'>
              {o.operarios.map((p) => (
                <Badge key={p.id} variant='outline' size='lg' style={{ textTransform: 'none' }}>
                  {p.name}
                </Badge>
              ))}
            </Group>
          </>
        )}
      </Card>

      {/* Acciones: fijas abajo en el celular; al final en escritorio. */}
      <Box
        pos={mobile ? 'fixed' : 'static'}
        bottom='var(--phone-tab-bar-h, 0px)'
        left={0}
        right={0}
        p={mobile ? 'md' : 0}
        bg={mobile ? 'var(--mantine-color-body)' : undefined}
        style={mobile ? { borderTop: '1px solid var(--mantine-color-default-border)', zIndex: 150 } : undefined}
      >
        <Group grow={mobile} align={mobile ? 'stretch' : undefined} justify='flex-end' gap={mobile ? 'xs' : 'sm'}>
          <Button variant='default' size={mobile ? 'md' : 'lg'} {...phoneBarButton(mobile)} leftSection={mobile ? undefined : <IconPrinter size={18} />} component={Link} href={informeHref} data-testid='ot-informe'>
            {mobile ? 'Informe' : 'Informe / PDF'}
          </Button>
          {/* R4: el visto bueno del operario es opcional y ya no frena el cierre; se puede dar mientras esté abierta. */}
          {o.puedeVistoOperario && o.siguiente !== 'OPERARIO' && (
            <Button
              variant='light'
              size={mobile ? 'md' : 'lg'}
              leftSection={mobile ? undefined : <IconSquareCheck size={18} />}
              onClick={() => setConfirmar('OPERARIO')}
              styles={{ label: { whiteSpace: 'normal', lineHeight: 1.15 } }}
              {...phoneBarButton(mobile)}
              data-testid='ot-visto-operario'
            >
              {BOTON_VISTO.OPERARIO}
            </Button>
          )}
          {o.siguiente && (
            <Button
              color={o.siguiente === 'SUPERVISOR' ? 'red' : undefined}
              size={mobile ? 'md' : 'lg'}
              leftSection={mobile ? undefined : o.siguiente === 'SUPERVISOR' ? <IconLock size={18} /> : <IconSquareCheck size={18} />}
              onClick={() => setConfirmar(o.siguiente)}
              styles={{ label: { whiteSpace: 'normal', lineHeight: 1.15 } }}
              {...phoneBarButton(mobile)}
              data-testid={o.siguiente === 'SUPERVISOR' ? 'ot-cerrar' : 'ot-visto-bueno'}
              data-rol={o.siguiente}
            >
              {BOTON_VISTO[o.siguiente]}
            </Button>
          )}
        </Group>
      </Box>

      {/* Actividad de TEXTO LIBRE (2026-10-17): el texto es obligatorio y se guarda con la actividad. */}
      <Modal
        opened={textoPara !== null}
        onClose={() => busy === null && setTextoPara(null)}
        title={<Text fw={700} size='lg'>{textoPara?.nombre ?? ''}</Text>}
        fullScreen={mobile}
        size='md'
        radius={mobile ? 0 : 'md'}
      >
        <Stack gap='sm'>
          {operador && <Text>Registra: <b>{operador.nombre}</b></Text>}
          <Textarea
            size='md'
            label='Escriba qué pasó (obligatorio)'
            autosize
            minRows={3}
            maxRows={8}
            maxLength={OT_LIMITS.textoLibre}
            value={texto}
            onChange={(e) => setTexto(e.currentTarget.value)}
            description={`${texto.trim().length}/${OT_LIMITS.textoLibre} · mínimo ${OT_LIMITS.textoLibreMin}. Queda con la hora del servidor y no se puede editar ni borrar.`}
            data-autofocus
            data-testid='ot-texto-libre'
          />
          <Group grow={mobile} justify='flex-end' gap='sm'>
            <Button variant='default' size='lg' onClick={() => setTextoPara(null)} disabled={busy !== null}>
              Cancelar
            </Button>
            <Button
              size='lg'
              loading={textoPara !== null && busy === textoPara.id_actividad}
              disabled={texto.trim().length < OT_LIMITS.textoLibreMin}
              onClick={() => textoPara && registrar(textoPara, texto)}
              data-testid='ot-texto-libre-registrar'
            >
              Registrar
            </Button>
          </Group>
        </Stack>
      </Modal>

      <ConfirmacionBitacoraModal
        opened={confirmar !== null}
        onClose={() => setConfirmar(null)}
        rol={confirmar ?? 'SUPERVISOR'}
        titulo={confirmar === 'SUPERVISOR' || !confirmar ? `Cerrar bitácora ${codigoOt(o.consecutivo)}` : `${BOTON_VISTO[confirmar]} · ${codigoOt(o.consecutivo)}`}
        personas={personasConfirman}
        operadores={o.operadores}
        idUsuarioSesion={o.idUsuarioSesion}
        cargando={confirmar === 'SUPERVISOR' && supervisores.loading}
        onConfirmar={confirmarBitacora}
      />

      {o.puedeGestionar && (
        <AgregarOperadoresModal
          opened={agregar}
          onClose={() => setAgregar(false)}
          idCompany={company.idCompany}
          idOrden={o.id}
          yaProgramados={o.operadores.map((p) => p.id)}
          onDone={async (n) => {
            setAgregar(false);
            const text = n === 1 ? 'Se agregó 1 operario a la bitácora.' : `Se agregaron ${n} operarios a la bitácora.`;
            setAviso({ ok: true, text });
            toast.success(text);
            await detalle.reload(true);
            arriba();
          }}
        />
      )}
      <Modal
        opened={notaPara !== null}
        onClose={() => !notaBusy && setNotaPara(null)}
        title={<Text fw={700} size='lg'>Nota de corrección</Text>}
        fullScreen={mobile}
        size='md'
        radius={mobile ? 0 : 'md'}
      >
        {notaPara && (
          <Stack gap='sm'>
            <Text size='sm'>
              Registro: <b>{notaPara.actividad}</b> a las <b>{notaPara.hora}</b>. El registro no se borra ni se edita: la nota queda debajo, con la hora del servidor y su usuario.
            </Text>
            <Textarea
              size='md'
              autosize
              minRows={3}
              maxLength={OT_NOTA_MAX}
              placeholder='Ej.: me equivoqué de actividad, era Alimentación tapón.'
              value={notaTexto}
              onChange={(e) => setNotaTexto(e.currentTarget.value)}
              data-testid='ot-nota-texto'
            />
            <Group justify='flex-end'>
              <Button variant='default' onClick={() => setNotaPara(null)} disabled={notaBusy}>Cancelar</Button>
              <Button
                color='orange'
                loading={notaBusy}
                disabled={notaTexto.trim().length < OT_NOTA_MIN}
                onClick={async () => {
                  setNotaBusy(true);
                  try {
                    await otSend(`/api/bitacora-proceso/${o.id}/registros/${notaPara.id}/notas?company=${company.idCompany}`, 'POST', { texto: notaTexto });
                    toast.success('Nota registrada.');
                    setNotaPara(null);
                    await detalle.reload(true);
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : String(e));
                  } finally {
                    setNotaBusy(false);
                  }
                }}
                data-testid='ot-nota-guardar'
              >
                Guardar nota
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}

/** El supervisor agrega operarios del maestro a la bitácora abierta (solo se agregan, nunca se quitan). */
function AgregarOperadoresModal({
  opened,
  onClose,
  idCompany,
  idOrden,
  yaProgramados,
  onDone,
}: {
  opened: boolean;
  onClose: () => void;
  idCompany: number;
  idOrden: number;
  yaProgramados: number[];
  onDone: (agregados: number) => void;
}) {
  const mobile = useMediaQuery('(max-width: 48em)') ?? false;
  const maestro = useOtFetch<{ operadores: OperadorMaestro[] }>(opened ? `/api/bitacora-proceso/operadores?company=${idCompany}` : null);
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const disponibles = (maestro.data?.operadores ?? []).filter((p) => !yaProgramados.includes(p.id_operador));

  const guardar = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await otSend<{ agregados: number }>(`/api/bitacora-proceso/${idOrden}/operadores?company=${idCompany}`, 'POST', { operadores: sel.map(Number) });
      setSel([]);
      onDone(r.agregados);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={opened} onClose={() => !busy && onClose()} title={<Text fw={700} size='lg'>Agregar operarios</Text>} fullScreen={mobile} size='md' radius={mobile ? 0 : 'md'}>
      <Stack gap='md'>
        {error && <Alert color='red' icon={<IconAlertTriangle size={18} />}>{error}</Alert>}
        {maestro.loading ? (
          <Loader size='sm' />
        ) : disponibles.length === 0 ? (
          <Text c='dimmed'>Todos los operarios activos ya están en esta bitácora. Agregue operarios nuevos en el catálogo (Operarios).</Text>
        ) : (
          <ScrollArea.Autosize mah={mobile ? 420 : 320} type='auto' offsetScrollbars>
            <Checkbox.Group value={sel} onChange={setSel}>
              <Stack gap={6}>
                {disponibles.map((p) => (
                  <Checkbox.Card key={p.id_operador} value={String(p.id_operador)} radius='md' p='sm' withBorder>
                    <Group wrap='nowrap' gap='sm' mih={40}>
                      <Checkbox.Indicator size='md' />
                      <Text fw={500}>{p.nombre}</Text>
                    </Group>
                  </Checkbox.Card>
                ))}
              </Stack>
            </Checkbox.Group>
          </ScrollArea.Autosize>
        )}
        <Group grow={mobile} justify='flex-end'>
          <Button variant='default' size='md' h={52} onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button size='md' h={52} onClick={guardar} loading={busy} disabled={sel.length === 0}>
            Agregar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
