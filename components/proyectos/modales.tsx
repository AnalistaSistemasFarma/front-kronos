'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Group,
  Modal,
  Radio,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { useDebouncedValue, useMediaQuery } from '@mantine/hooks';
import { IconAlertCircle, IconInfoCircle, IconMail, IconMessagePlus, IconPencil, IconRobot, IconSearch, IconTicket, IconUserPlus } from '@tabler/icons-react';
import AgentAvatar from '../chat/AgentAvatar';
import SgcSelect from '../sgc/SgcSelect';
import { MAX_LINK_SUMMARY_CHARS, type ProjectProfile } from '../../lib/chat/projects-rules';
import { avisoSinCodigo } from '../../lib/proyectos/agentes-desarrollo-rules';

/** Tope del nombre de una conversación (igual a MAX_TITULO_HILO_CHARS de lib/proyectos/hilos-rules.ts). */
const MAX_TITULO_HILO = 120;
import type {
  AgenteDesignableDto,
  CandidatoDto,
  HiloElegibleDto,
  ProyectoDetalleDto,
  SolicitudElegibleDto,
} from '../../lib/proyectos/tipos';
import { apiGet, apiSend, fechaCorta } from './api';
import { CONSULTA_ESCRITORIO, EsqueletoFilas } from './ui';
import css from './proyectos.module.css';

/** Marco común: a pantalla completa en celular y tableta, con el pie de acciones fijo. */
export function Marco({
  opened,
  onClose,
  titulo,
  icono,
  children,
  pie,
  testId,
}: {
  opened: boolean;
  onClose: () => void;
  titulo: string;
  icono: ReactNode;
  children: ReactNode;
  pie: ReactNode;
  testId: string;
}) {
  const escritorio = useMediaQuery(CONSULTA_ESCRITORIO) ?? true;
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen={!escritorio}
      size='lg'
      radius='md'
      centered
      classNames={{ content: css.modalTactil }}
      closeButtonProps={{ size: escritorio ? 'md' : 'xl', 'aria-label': 'Cerrar' }}
      title={
        <Group gap={8} wrap='nowrap'>
          {icono}
          <Text fw={700}>{titulo}</Text>
        </Group>
      }
      data-testid={testId}
    >
      <Stack gap='md'>
        {children}
        <Group justify='flex-end' gap='sm' className={escritorio ? undefined : css.pieModal}>
          {pie}
        </Group>
      </Stack>
    </Modal>
  );
}

export function ErrorArriba({ error, onClose }: { error: string | null; onClose: () => void }) {
  if (!error) return null;
  return (
    <Alert color='red' radius='md' icon={<IconAlertCircle size={18} />} withCloseButton onClose={onClose} py={8}>
      {error}
    </Alert>
  );
}

/* ─────────────────────────── Nueva conversación ─────────────────────────── */

export function NuevaConversacionModal({
  opened,
  proyecto,
  onClose,
  onCreada,
}: {
  opened: boolean;
  proyecto: ProyectoDetalleDto;
  onClose: () => void;
  onCreada: (idConversation: number) => void;
}) {
  const disponibles = proyecto.agents.filter((a) => a.puedoEscribir);
  const [agente, setAgente] = useState<string>('');
  const [titulo, setTitulo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setTitulo('');
    setError(null);
    setAgente(disponibles[0]?.code ?? '');
  }, [opened]);

  const crear = async () => {
    setEnviando(true);
    setError(null);
    const r = await apiSend<{ idConversation: number }>('POST', `/api/proyectos/${proyecto.idProject}/conversaciones`, { agentCode: agente, title: titulo }, 'No se pudo abrir la conversación.');
    setEnviando(false);
    if (r.ok) onCreada(r.data.idConversation);
    else setError(r.error);
  };

  return (
    <Marco
      opened={opened}
      onClose={onClose}
      titulo='Nueva conversación'
      icono={<IconMessagePlus size={20} />}
      testId='proyecto-modal-conversacion'
      pie={
        <>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => void crear()} loading={enviando} disabled={!agente}>
            Abrir conversación
          </Button>
        </>
      }
    >
      <ErrorArriba error={error} onClose={() => setError(null)} />
      <Radio.Group value={agente} onChange={setAgente} label='¿Con qué asistente?' description='Cada conversación tiene su propia memoria y usa el plan de su asistente.'>
        <Stack gap={6} mt={6}>
          {proyecto.agents.map((a) => (
            <Radio.Card
              key={a.code}
              value={a.code}
              disabled={!a.puedoEscribir}
              className={css.opcion}
              data-checked={agente === a.code ? 'true' : 'false'}
              data-disabled={!a.puedoEscribir ? 'true' : 'false'}
              radius='md'
            >
              <Group wrap='nowrap' gap='sm'>
                <Radio.Indicator disabled={!a.puedoEscribir} />
                <AgentAvatar code={a.code} displayName={a.displayName} avatarUrl={a.avatarUrl} avatarVersion={a.avatarVersion} size={30} showStatus={false} withTooltip={false} />
                <div style={{ minWidth: 0 }}>
                  <Text size='sm' fw={600}>
                    {a.displayName}
                  </Text>
                  <Text size='xs' c='dimmed' lineClamp={1}>
                    {a.puedoEscribir ? a.handle ?? '' : a.motivo}
                  </Text>
                </div>
              </Group>
            </Radio.Card>
          ))}
        </Stack>
      </Radio.Group>
      <TextInput label='Título (opcional)' placeholder='Ej.: Cotizaciones de octubre' value={titulo} onChange={(e) => setTitulo(e.currentTarget.value)} maxLength={120} />
    </Marco>
  );
}

/* ───────────────────────────── Vincular correo ──────────────────────────── */

export function VincularCorreoModal({
  opened,
  proyecto,
  onClose,
  onVinculado,
}: {
  opened: boolean;
  proyecto: ProyectoDetalleDto;
  onClose: () => void;
  onVinculado: () => void;
}) {
  const [q, setQ] = useState('');
  const [qDeb] = useDebouncedValue(q, 350);
  const [hilos, setHilos] = useState<HiloElegibleDto[] | null>(null);
  const [buzon, setBuzon] = useState<string | null>(null);
  const [elegido, setElegido] = useState<HiloElegibleDto | null>(null);
  const [resumen, setResumen] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortar = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!opened) return;
    setQ('');
    setElegido(null);
    setResumen('');
    setError(null);
  }, [opened]);

  useEffect(() => {
    if (!opened || elegido) return;
    abortar.current?.abort();
    const ac = new AbortController();
    abortar.current = ac;
    setHilos(null);
    void apiGet<{ mailbox: string; threads: HiloElegibleDto[] }>(
      `/api/proyectos/${proyecto.idProject}/vinculos/correos?q=${encodeURIComponent(qDeb.trim())}`,
      'No se pudo leer su buzón.',
      ac.signal
    ).then((r) => {
      if (ac.signal.aborted) return;
      if (r.ok) {
        setHilos(r.data.threads);
        setBuzon(r.data.mailbox);
      } else {
        setHilos([]);
        if (r.error) setError(r.error);
      }
    });
    return () => ac.abort();
  }, [opened, qDeb, proyecto.idProject, elegido]);

  const escoger = (h: HiloElegibleDto) => {
    setElegido(h);
    setResumen((h.extracto ?? '').slice(0, MAX_LINK_SUMMARY_CHARS));
  };

  const vincular = async () => {
    if (!elegido) return;
    setEnviando(true);
    setError(null);
    const r = await apiSend('POST', `/api/proyectos/${proyecto.idProject}/vinculos/correos`, { conversationId: elegido.conversationId, summary: resumen }, 'No se pudo vincular el correo.');
    setEnviando(false);
    if (r.ok) onVinculado();
    else setError(r.error);
  };

  return (
    <Marco
      opened={opened}
      onClose={onClose}
      titulo='Vincular un correo'
      icono={<IconMail size={20} />}
      testId='proyecto-modal-correo'
      pie={
        elegido ? (
          <>
            <Button variant='default' onClick={() => setElegido(null)}>
              Volver
            </Button>
            <Button onClick={() => void vincular()} loading={enviando}>
              Vincular al proyecto
            </Button>
          </>
        ) : (
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
        )
      }
    >
      <ErrorArriba error={error} onClose={() => setError(null)} />
      {elegido ? (
        <Stack gap='sm'>
          <div>
            <Text size='sm' fw={600}>
              {elegido.subject || '(Sin asunto)'}
            </Text>
            <Text size='xs' c='dimmed'>
              {elegido.senderName ?? elegido.senderEmail} · {fechaCorta(elegido.lastMessageAt)}
            </Text>
          </div>
          <Textarea
            label='Resumen que verán los miembros y los asistentes'
            description='Revíselo: es lo único del contenido que se comparte. El cuerpo del correo sigue solo en su buzón.'
            value={resumen}
            onChange={(e) => setResumen(e.currentTarget.value)}
            maxLength={MAX_LINK_SUMMARY_CHARS}
            autosize
            minRows={3}
            maxRows={8}
          />
          <Text size='xs' c='dimmed' ta='right'>
            {resumen.length} / {MAX_LINK_SUMMARY_CHARS}
          </Text>
        </Stack>
      ) : (
        <Stack gap='sm'>
          <Text size='xs' c='dimmed'>
            Solo aparecen hilos de su propio buzón{buzon ? ` (${buzon})` : ''}.
          </Text>
          <TextInput
            placeholder='Buscar por asunto o remitente'
            leftSection={<IconSearch size={16} />}
            value={q}
            onChange={(e) => setQ(e.currentTarget.value)}
            radius='xl'
            aria-label='Buscar correos'
          />
          {hilos === null ? (
            <EsqueletoFilas n={5} />
          ) : hilos.length === 0 ? (
            <Text size='sm' c='dimmed' ta='center' py='md'>
              No se encontraron correos.
            </Text>
          ) : (
            <Stack gap={4}>
              {hilos.map((h) => (
                <UnstyledButton
                  key={h.conversationId}
                  className={`${css.fila} ${css.filaBoton}`}
                  onClick={() => escoger(h)}
                  disabled={h.yaVinculado}
                  style={h.yaVinculado ? { opacity: 0.55, cursor: 'default' } : undefined}
                  data-testid='proyecto-hilo-elegible'
                >
                  <IconMail size={20} style={{ flexShrink: 0 }} color='var(--mantine-color-dimmed)' />
                  <div className={css.item} style={{ flex: 1 }}>
                    <Group justify='space-between' wrap='nowrap' gap={6}>
                      <Text size='sm' fw={600} className={css.truncar}>
                        {h.subject || '(Sin asunto)'}
                      </Text>
                      <Text size='xs' c='dimmed' style={{ flexShrink: 0 }}>
                        {h.yaVinculado ? 'Ya vinculado' : fechaCorta(h.lastMessageAt)}
                      </Text>
                    </Group>
                    <Text size='xs' c='dimmed' className={css.truncar}>
                      {h.senderName ?? h.senderEmail}
                      {h.extracto ? ` — ${h.extracto}` : ''}
                    </Text>
                  </div>
                </UnstyledButton>
              ))}
            </Stack>
          )}
        </Stack>
      )}
    </Marco>
  );
}

/* ──────────────────────────── Vincular solicitud ────────────────────────── */

export function VincularSolicitudModal({
  opened,
  proyecto,
  onClose,
  onVinculado,
}: {
  opened: boolean;
  proyecto: ProyectoDetalleDto;
  onClose: () => void;
  onVinculado: () => void;
}) {
  const [q, setQ] = useState('');
  const [qDeb] = useDebouncedValue(q, 350);
  const [lista, setLista] = useState<SolicitudElegibleDto[] | null>(null);
  const [enviando, setEnviando] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (opened) {
      setQ('');
      setError(null);
    }
  }, [opened]);

  useEffect(() => {
    if (!opened) return;
    const ac = new AbortController();
    setLista(null);
    void apiGet<{ requests: SolicitudElegibleDto[] }>(
      `/api/proyectos/${proyecto.idProject}/vinculos/solicitudes?q=${encodeURIComponent(qDeb.trim())}`,
      'No se pudieron buscar las solicitudes.',
      ac.signal
    ).then((r) => {
      if (ac.signal.aborted) return;
      setLista(r.ok ? r.data.requests : []);
      if (!r.ok && r.error) setError(r.error);
    });
    return () => ac.abort();
  }, [opened, qDeb, proyecto.idProject]);

  const vincular = async (idRequest: number) => {
    setEnviando(idRequest);
    setError(null);
    const r = await apiSend('POST', `/api/proyectos/${proyecto.idProject}/vinculos/solicitudes`, { idRequest }, 'No se pudo vincular la solicitud.');
    setEnviando(null);
    if (r.ok) onVinculado();
    else setError(r.error);
  };

  return (
    <Marco
      opened={opened}
      onClose={onClose}
      titulo='Vincular una solicitud'
      icono={<IconTicket size={20} />}
      testId='proyecto-modal-solicitud'
      pie={
        <Button variant='default' onClick={onClose}>
          Cerrar
        </Button>
      }
    >
      <ErrorArriba error={error} onClose={() => setError(null)} />
      <Text size='xs' c='dimmed'>
        Casos de {proyecto.company.companyName} en los que usted participa (solicitante, responsable o con una tarea).
      </Text>
      <TextInput
        placeholder='Número o asunto de la solicitud'
        leftSection={<IconSearch size={16} />}
        value={q}
        onChange={(e) => setQ(e.currentTarget.value)}
        radius='xl'
        aria-label='Buscar solicitudes'
      />
      {lista === null ? (
        <EsqueletoFilas n={5} />
      ) : lista.length === 0 ? (
        <Text size='sm' c='dimmed' ta='center' py='md'>
          No se encontraron solicitudes.
        </Text>
      ) : (
        <Stack gap={4}>
          {lista.map((s) => (
            <Group key={s.idRequest} wrap='nowrap' gap='sm' className={css.fila} style={{ border: '1px solid var(--mantine-color-default-border)' }}>
              <div className={css.item} style={{ flex: 1 }}>
                <Group gap={6} wrap='nowrap'>
                  <Text size='sm' fw={700} style={{ flexShrink: 0 }}>
                    #{s.idRequest}
                  </Text>
                  <Text size='sm' className={css.truncar}>
                    {s.subject}
                  </Text>
                </Group>
                <Text size='xs' c='dimmed' className={css.truncar}>
                  {[s.estado, s.processName, fechaCorta(s.createdAt)].filter(Boolean).join(' · ')}
                </Text>
              </div>
              <Button size='xs' variant='light' disabled={s.yaVinculada} loading={enviando === s.idRequest} onClick={() => void vincular(s.idRequest)}>
                {s.yaVinculada ? 'Vinculada' : 'Vincular'}
              </Button>
            </Group>
          ))}
        </Stack>
      )}
    </Marco>
  );
}

/* ──────────────────────────────── Invitar ──────────────────────────────── */

export function InvitarModal({
  opened,
  proyecto,
  onClose,
  onInvitados,
}: {
  opened: boolean;
  proyecto: ProyectoDetalleDto;
  onClose: () => void;
  onInvitados: (n: number) => void;
}) {
  const [candidatos, setCandidatos] = useState<CandidatoDto[] | null>(null);
  const [elegidos, setElegidos] = useState<string[]>([]);
  const [rol, setRol] = useState<'editor' | 'reader'>('editor');
  const [q, setQ] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Advertencia (2026-11-29): asistentes del proyecto que las personas elegidas no tienen asignados.
  const [avisos, setAvisos] = useState<{ idUser: string; name: string; agentes: string[] }[]>([]);

  useEffect(() => {
    if (!opened || elegidos.length === 0) {
      setAvisos([]);
      return;
    }
    let vigente = true;
    const t = setTimeout(() => {
      void apiGet<{ avisos: { idUser: string; name: string; agentes: string[] }[] }>(
        `/api/proyectos/${proyecto.idProject}/miembros?asistentes=${encodeURIComponent(elegidos.join(','))}`,
        'No se pudo revisar los asistentes.'
      ).then((r) => {
        if (vigente) setAvisos(r.ok ? r.data.avisos : []);
      });
    }, 300);
    return () => {
      vigente = false;
      clearTimeout(t);
    };
  }, [opened, elegidos, proyecto.idProject]);

  useEffect(() => {
    if (!opened) return;
    setElegidos([]);
    setQ('');
    setRol('editor');
    setError(null);
    setCandidatos(null);
    void apiGet<{ users: CandidatoDto[] }>(`/api/proyectos/${proyecto.idProject}/miembros?candidatos=1`, 'No se pudo cargar la lista de personas.').then((r) => {
      setCandidatos(r.ok ? r.data.users : []);
      if (!r.ok) setError(r.error);
    });
  }, [opened, proyecto.idProject]);

  const filtrados = (candidatos ?? []).filter((u) => {
    const t = q.trim().toLowerCase();
    return !t || u.name.toLowerCase().includes(t) || u.email.toLowerCase().includes(t) || (u.companies ?? []).some((c) => c.toLowerCase().includes(t));
  });

  const invitar = async () => {
    setEnviando(true);
    setError(null);
    const r = await apiSend('POST', `/api/proyectos/${proyecto.idProject}/miembros`, { idUsers: elegidos, role: rol }, 'No se pudo invitar.');
    setEnviando(false);
    if (r.ok) onInvitados(elegidos.length);
    else setError(r.error);
  };

  return (
    <Marco
      opened={opened}
      onClose={onClose}
      titulo='Invitar al proyecto'
      icono={<IconUserPlus size={20} />}
      testId='proyecto-modal-invitar'
      pie={
        <>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => void invitar()} loading={enviando} disabled={elegidos.length === 0}>
            Invitar{elegidos.length > 0 ? ` (${elegidos.length})` : ''}
          </Button>
        </>
      }
    >
      <ErrorArriba error={error} onClose={() => setError(null)} />
      <Text size='xs' c='dimmed'>
        Aparecen las personas de cualquier empresa del grupo con el permiso Proyectos. Verán todo lo trabajado en el proyecto. Un asistente que no
        tengan asignado lo usan solo en las conversaciones del proyecto con él.
      </Text>
      {avisos.length > 0 && (
        <Alert color='yellow' radius='md' icon={<IconAlertCircle size={18} />} py={8} data-testid='proyecto-invitar-aviso-asistentes'>
          <Text size='xs' fw={600}>
            Atención: {avisos.length === 1 ? 'esta persona no tiene asignados' : 'estas personas no tienen asignados'} algunos asistentes del proyecto.
          </Text>
          {avisos.map((a) => (
            <Text size='xs' key={a.idUser}>
              {a.name}: {a.agentes.join(', ')}.
            </Text>
          ))}
          <Text size='xs'>
            Podrá{avisos.length === 1 ? '' : 'n'} usarlos solo en las conversaciones de este proyecto con esos asistentes, no en otras ni en su chat. Los
            asistentes trabajan con sus conectores (por ejemplo SAP) también para {avisos.length === 1 ? 'esta persona' : 'estas personas'}.
          </Text>
        </Alert>
      )}
      <Stack gap={4}>
        <Text size='sm' fw={500}>
          Rol
        </Text>
        <SegmentedControl
          value={rol}
          onChange={(v) => setRol(v as 'editor' | 'reader')}
          data={[
            { value: 'editor', label: 'Editor' },
            { value: 'reader', label: 'Lector' },
          ]}
          fullWidth
        />
        <Text size='xs' c='dimmed'>
          {rol === 'editor' ? 'Conversa con los asistentes, vincula correos y solicitudes y carga archivos.' : 'Solo consulta: no escribe ni vincula.'}
        </Text>
      </Stack>
      <TextInput placeholder='Buscar por nombre, correo o empresa' leftSection={<IconSearch size={16} />} value={q} onChange={(e) => setQ(e.currentTarget.value)} radius='xl' aria-label='Buscar personas' />
      {candidatos === null ? (
        <EsqueletoFilas n={4} />
      ) : filtrados.length === 0 ? (
        <Text size='sm' c='dimmed' ta='center' py='md'>
          No hay más personas que se puedan invitar.
        </Text>
      ) : (
        <Checkbox.Group value={elegidos} onChange={setElegidos}>
          <Stack gap={4}>
            {filtrados.map((u) => (
              <Checkbox.Card key={u.id} value={u.id} className={css.opcion} data-checked={elegidos.includes(u.id) ? 'true' : 'false'} radius='md'>
                <Group wrap='nowrap' gap='sm'>
                  <Checkbox.Indicator />
                  <div style={{ minWidth: 0 }}>
                    <Text size='sm' className={css.truncar}>
                      {u.name}
                    </Text>
                    <Text size='xs' c='dimmed' className={css.truncar}>
                      {u.email}
                      {u.companies && u.companies.length > 0 ? ` · ${u.companies.join(', ')}` : ''}
                    </Text>
                  </div>
                </Group>
              </Checkbox.Card>
            ))}
          </Stack>
        </Checkbox.Group>
      )}
    </Marco>
  );
}

/* ──────────────────────────── Designar asistente ────────────────────────── */

export function DesignarAgenteModal({
  opened,
  proyecto,
  onClose,
  onDesignados,
}: {
  opened: boolean;
  proyecto: ProyectoDetalleDto;
  onClose: () => void;
  onDesignados: () => void;
}) {
  const [candidatos, setCandidatos] = useState<AgenteDesignableDto[] | null>(null);
  const [elegidos, setElegidos] = useState<string[]>([]);
  // Proyecto creado SIN asistentes (2026-11-10): con el primero se escoge el perfil de conectores.
  const [perfiles, setPerfiles] = useState<ProjectProfile[] | null>(null);
  const [perfil, setPerfil] = useState<string | null>(null);
  // El proyecto tiene acceso a código: los asistentes de negocio entran sin él (aviso, no bloqueo).
  const [conCodigo, setConCodigo] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setElegidos([]);
    setError(null);
    setCandidatos(null);
    setPerfiles(null);
    setPerfil(null);
    setConCodigo(false);
    void apiGet<{ agents: AgenteDesignableDto[]; eligePerfil?: boolean; profiles?: ProjectProfile[]; conCodigo?: boolean }>(
      `/api/proyectos/${proyecto.idProject}/agentes`,
      'No se pudo cargar la lista de asistentes.'
    ).then((r) => {
      setCandidatos(r.ok ? r.data.agents : []);
      setPerfiles(r.ok && r.data.eligePerfil ? r.data.profiles ?? [] : null);
      setConCodigo(r.ok && r.data.conCodigo === true);
      if (!r.ok) setError(r.error);
    });
  }, [opened, proyecto.idProject]);

  // Solo los perfiles que admiten TODOS los escogidos (igual que en «Nuevo proyecto»).
  const comunes = (() => {
    if (!perfiles || !candidatos) return [];
    const marcados = candidatos.filter((a) => elegidos.includes(a.code));
    if (marcados.length === 0) return [];
    // Uno de OTRA empresa trabaja con el perfil de SU empresa: no restringe el del proyecto.
    return perfiles.filter((p) => marcados.every((a) => Boolean(a.otraEmpresa) || a.profiles.includes(p.key)));
  })();
  const perfilValido = perfil !== null && comunes.some((p) => p.key === perfil) ? perfil : comunes[0]?.key ?? null;
  const avisoNegocio = conCodigo
    ? avisoSinCodigo((candidatos ?? []).filter((a) => elegidos.includes(a.code) && a.esDesarrollo !== true).map((a) => a.displayName))
    : '';

  const designar = async () => {
    setEnviando(true);
    setError(null);
    const r = await apiSend(
      'POST',
      `/api/proyectos/${proyecto.idProject}/agentes`,
      { agentCodes: elegidos, ...(perfiles ? { profile: perfilValido } : {}) },
      'No se pudo agregar el asistente.'
    );
    setEnviando(false);
    if (r.ok) onDesignados();
    else setError(r.error);
  };

  return (
    <Marco
      opened={opened}
      onClose={onClose}
      titulo='Agregar asistentes'
      icono={<IconRobot size={20} />}
      testId='proyecto-modal-agentes'
      pie={
        <>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => void designar()} loading={enviando} disabled={elegidos.length === 0 || (perfiles !== null && perfilValido === null)}>
            Agregar
          </Button>
        </>
      }
    >
      <ErrorArriba error={error} onClose={() => setError(null)} />
      <Text size='xs' c='dimmed'>
        {perfiles
          ? `Asistentes que usted tiene en ${proyecto.company.companyName}, con proyectos habilitados. Con el primero se escogen los conectores del proyecto.`
          : `Asistentes que usted tiene en ${proyecto.company.companyName}, con proyectos habilitados y con el perfil «${proyecto.profile.label}».`}
      </Text>
      {candidatos === null ? (
        <EsqueletoFilas n={3} />
      ) : candidatos.length === 0 ? (
        <Text size='sm' c='dimmed' ta='center' py='md'>
          No hay más asistentes que se puedan agregar.
        </Text>
      ) : (
        <Checkbox.Group value={elegidos} onChange={setElegidos}>
          <Stack gap={4}>
            {candidatos.map((a) => (
              <Checkbox.Card key={a.code} value={a.code} className={css.opcion} data-checked={elegidos.includes(a.code) ? 'true' : 'false'} radius='md'>
                <Group wrap='nowrap' gap='sm'>
                  <Checkbox.Indicator />
                  <AgentAvatar code={a.code} displayName={a.displayName} avatarUrl={a.avatarUrl} avatarVersion={a.avatarVersion} size={30} showStatus={false} withTooltip={false} />
                  <Stack gap={0}>
                    <Text size='sm' fw={600}>
                      {a.displayName}
                    </Text>
                    {a.otraEmpresa && (
                      <Text size='xs' c='dimmed' data-testid='proyecto-agente-otra-empresa'>
                        De {a.otraEmpresa.companyName}: trabaja con los conectores de {a.otraEmpresa.profileLabel}
                      </Text>
                    )}
                  </Stack>
                </Group>
              </Checkbox.Card>
            ))}
          </Stack>
        </Checkbox.Group>
      )}
      {avisoNegocio && (
        <Alert color='blue' variant='light' radius='md' icon={<IconInfoCircle size={18} />} py={8} data-testid='proyecto-agentes-sin-codigo'>
          {avisoNegocio}
        </Alert>
      )}
      {perfiles && candidatos && candidatos.length > 0 && (
        <SgcSelect
          label='Conectores (perfil)'
          description={
            comunes.find((p) => p.key === perfilValido)?.description ??
            'Escoja primero los asistentes: solo se ofrecen los perfiles que admiten todos. Quedan fijos en el proyecto.'
          }
          data={comunes.map((p) => ({ value: p.key, label: p.label }))}
          value={perfilValido}
          onChange={setPerfil}
          allowDeselect={false}
          disabled={comunes.length === 0}
          required
          data-testid='proyecto-agentes-perfil'
        />
      )}
    </Marco>
  );
}

/* ─────────────────────────── Renombrar conversación ─────────────────────────── */

export function RenombrarConversacionModal({
  opened,
  idProject,
  conversacion,
  onClose,
  onRenombrada,
}: {
  opened: boolean;
  idProject: number;
  conversacion: { id: number; title: string | null } | null;
  onClose: () => void;
  onRenombrada: (title: string) => void;
}) {
  const [titulo, setTitulo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setTitulo(conversacion?.title ?? '');
    setError(null);
  }, [opened, conversacion]);

  const limpio = titulo.replace(/\s+/g, ' ').trim();
  const guardar = async () => {
    if (!conversacion) return;
    setEnviando(true);
    setError(null);
    const r = await apiSend<{ title: string }>(
      'PATCH',
      `/api/proyectos/${idProject}/conversaciones/${conversacion.id}`,
      { title: limpio },
      'No se pudo renombrar la conversación.'
    );
    setEnviando(false);
    if (r.ok) onRenombrada(r.data.title);
    else setError(r.error);
  };

  return (
    <Marco
      opened={opened}
      onClose={onClose}
      titulo='Renombrar conversación'
      icono={<IconPencil size={20} />}
      testId='proyecto-modal-renombrar'
      pie={
        <>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => void guardar()} loading={enviando} disabled={!limpio || limpio === (conversacion?.title ?? '')}>
            Guardar
          </Button>
        </>
      }
    >
      <ErrorArriba error={error} onClose={() => setError(null)} />
      <TextInput
        label='Nombre de la conversación'
        description='Lo ven todos los miembros del proyecto. El cambio queda registrado.'
        value={titulo}
        onChange={(e) => setTitulo(e.currentTarget.value)}
        maxLength={MAX_TITULO_HILO}
        data-autofocus
        onKeyDown={(e) => {
          if (e.key === 'Enter' && limpio && !enviando) void guardar();
        }}
        data-testid='proyecto-renombrar-titulo'
      />
    </Marco>
  );
}

/* ─────────────────────────────── Confirmar ─────────────────────────────── */

export function ConfirmarModal({
  opened,
  titulo,
  texto,
  accion,
  color = 'red',
  cargando,
  onClose,
  onConfirmar,
}: {
  opened: boolean;
  titulo: string;
  texto: string;
  accion: string;
  color?: string;
  cargando: boolean;
  onClose: () => void;
  onConfirmar: () => void;
}) {
  return (
    <Modal opened={opened} onClose={onClose} title={<Text fw={700}>{titulo}</Text>} centered radius='md' classNames={{ content: css.modalTactil }}>
      <Stack gap='md'>
        <Text size='sm'>{texto}</Text>
        <Group justify='flex-end' gap='sm'>
          <Button variant='default' onClick={onClose}>
            Cancelar
          </Button>
          <Button color={color} onClick={onConfirmar} loading={cargando}>
            {accion}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
