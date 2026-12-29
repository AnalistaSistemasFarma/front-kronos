/**
 * TURNO DE PROYECTO con un agente de OPENCLAW (HILOS_RUNNER=openclaw; 2026-10-27).
 * Es la versión openclaw de `atender` (puente.mjs): el camino de Claude Code no cambia.
 *
 * Reutiliza del puente de hilos: contexto del proyecto, Archivos, vinculados y cronograma,
 * adjuntos de entrada, propuestas del cronograma, validación de MEDIA: (adjuntos-salida.mjs),
 * archivado en la pestaña Archivos (archivar-proyecto.mjs), avisos de progreso y latido
 * (progreso.mjs), mensaje de corte, sesión por conversación (Estado) y consumo.
 *
 * NO suma capacidades al agente: sin conectores del proyecto ni del agente, sin PRUEBAS, sin
 * código, sin equipo de subagentes, sin plugins (config.mjs lo exige). El PDF del puente (HTML → PDF
 * con Chrome en sandbox) sí aplica desde 2026-10-27 (Nicolás Rivera: «sí, claro, con todos»).
 */
import { turnReferenceLine } from './turn-reference.mjs';
import { codeLine, dropPrivateNote, openPersonTurn, recordPublished, replyForNote, viewerOf } from './person-turn.mjs';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { prepararAdjuntos } from './adjuntos-salida.mjs';
import { prepararCodigoOpenclaw } from './openclaw/codigo.mjs';
import { copiarABandeja, dirBandeja, podarBandeja } from './openclaw/bandeja.mjs';
import { jsonParaCodigo } from './politica.mjs';
import { esNegocio } from './perfil-agente.mjs';
import { prepareVaultTurn, saveProjectToEngram, updateProjectNote, vaultHeaderText } from './vault-proyectos.mjs';
import { analizarComando, AYUDA, LIMPIAR } from './comandos.mjs';
import {
  asegurarCarpetas,
  bajarAdjuntos,
  newsBlock,
  bloqueRecuperacion,
  escribirHilo,
  leerPropuestas,
  limpiarPropuestas,
  clearOutgoingMatrices,
  readOutgoingMatrices,
  matricesNote,
  registrarConsumoLocal,
  rutasDelHilo,
  sincronizarArchivos,
  textoFallosDescarga,
  textoCronograma,
  textoVinculados,
} from './hilos.mjs';
import {
  abortarEnGateway,
  armarArgumentosOpenclaw,
  armarMensajeOpenclaw,
  claveCompleta,
  claveSesion,
  copySession,
  correrOpenclaw,
  entornoOpenclaw,
  esperarAnuncio,
  leerSalidaOpenclaw,
  MARGEN_TIMEOUT_OPENCLAW_S,
  recogerOutbox,
  textoEncabezadoOpenclaw,
  textoDelTurno,
  textoPdfOpenclaw,
  unirConMedios,
} from './openclaw.mjs';
import { textoDeMensaje } from './openclaw/seguimiento.mjs';
import { chatStyleRules, createProgressPublisher, deviceHeaderLine, finalAnswerText } from './chat-style.mjs';
import { convertirHtmlAPdf, convertirMarcasPdf, resolverChrome } from './pdf.mjs';
import { archivosDelTurno, archivosModificadosDesde, crearSupervisor, duracionLegible, errorSinReintento, PROMPT_REINTENTO_ERROR, textoAvisoProgreso, textoCorte, TEXTO_ERROR_FINAL } from './progreso.mjs';

const MAX_RESPUESTA = 40_000;

export const TEXTO_AYUDA_OPENCLAW = [
  '**Comandos en esta conversación de proyecto**',
  '',
  '- `/ayuda`: esta lista.',
  '- `/clear` (o `/nueva`): el asistente arranca una **memoria nueva** en esta conversación desde el próximo mensaje. El historial del chat sigue a la vista.',
  '',
  'Los demás comandos (`/goal`, `/compact`, skills…) no están disponibles con este asistente en Proyectos: escríbale lo que necesita en palabras.',
].join('\n');

/** ¿Es un lote de UN mensaje que es solo un comando? Devuelve { accion, texto? } o null. */
export function comandoOpenclaw(lote) {
  if (lote.length !== 1) return null;
  const c = analizarComando(lote[0]?.body);
  if (!c) return null;
  const nombre = String(c.nombre ?? '').toLowerCase();
  if (c.plugin) return { accion: 'responder', texto: `\`/${c.completo}\` no está disponible con este asistente en los proyectos. Escríbale lo que necesita en palabras; \`/ayuda\` muestra lo que sí funciona.` };
  if (AYUDA.has(nombre)) return { accion: 'responder', texto: TEXTO_AYUDA_OPENCLAW };
  if (LIMPIAR.has(nombre)) return { accion: 'limpiar' };
  return { accion: 'responder', texto: `\`/${nombre}\` no está disponible con este asistente en los proyectos. Escríbale lo que necesita en palabras; \`/ayuda\` muestra lo que sí funciona.` };
}

/**
 * Crea el `atender` y el `sugerirEquipo` del runner openclaw.
 * Dependencias inyectables para las pruebas: correr, abortar, observar, leerSesionGateway, anuncios.
 */
export function crearAtenderOpenclaw({
  cfg,
  synerlink,
  estado,
  archivador = null,
  log = () => {},
  correr = correrOpenclaw,
  abortar = abortarEnGateway,
  observar = null,
  leerSesionGateway = null,
  anunciosPendientes = null,
  medidor = null,
  politicaDelTurno = null,
  personBroker = null,
  copier = copySession,
  prepararCodigo = prepararCodigoOpenclaw,
  convertirPdf = convertirHtmlAPdf,
  chrome = undefined,
  ahora = Date.now,
}) {
  const oc = cfg.openclaw;
  const client = synerlink;
  // HTML → PDF en el puente (pdf.mjs), igual que con Claude Code: Chrome en sandbox, sin red.
  const chromePdf = cfg.pdf?.habilitado ? (chrome !== undefined ? chrome : resolverChrome({ explicito: cfg.pdf?.chrome ?? null, home: process.env.HOME })) : null;
  const recursos = oc.recursos ?? [];
  // Interim progress messages (chat-style.mjs, 2026-12-04; HILOS_AVANCE_EN_CHAT=no turns them off).
  const interimOn = cfg.interimProgress !== false;

  async function atender(claveConv, lote, synerlink = client) {
    const idConversation = Number(claveConv);
    const ids = lote.map((m) => m.id);
    // One session per author (person-turn.mjs): who starts the turn, and the ids that this session publishes.
    const viewer = viewerOf(lote);
    const published = [];
    synerlink = recordPublished(synerlink, published);
    let person = null;
    const inicio = ahora();
    let supervisor = null;
    let observador = null;
    let archivoMensaje = null;
    let progress = null;
    let stopProgressPoll = null;
    try {
      await synerlink.estado(idConversation, 'thinking', 'Preparando el proyecto…').catch(() => null);
      const contexto = await synerlink.contexto(idConversation);
      // Con openclaw el perfil de conectores del proyecto no cambia nada: el
      // agente siempre trabaja con SUS herramientas (los perfiles van vacíos).
      // Por eso no se rechaza un proyecto de otro perfil (Farmalógica, OLP…):
      // antes Duo devolvía «no está configurado» en proyectos de Farmalógica
      // (Nicolás, 2026-10-28).

      const comando = comandoOpenclaw(lote);
      if (comando?.accion === 'responder') {
        await synerlink.responder(idConversation, comando.texto);
        return;
      }
      if (comando?.accion === 'limpiar') {
        estado.reiniciarSesion(idConversation, { porPedido: true, upTo: Math.max(0, ...ids) });
        await synerlink.responder(
          idConversation,
          '🧹 Listo: esta conversación arranca una **memoria nueva** desde el próximo mensaje. El historial del chat sigue aquí, pero el asistente ya no lo tiene presente; si hace falta algo de antes, péguelo o resúmalo.'
        );
        return;
      }

      const rutas = rutasDelHilo(cfg.areaDir ?? cfg.hilosDir, contexto.project.idProject, idConversation);
      asegurarCarpetas(rutas);
      // Descargas tolerantes (2026-11-12): un archivo que no baja se salta y se le avisa al modelo.
      const fallosDescarga = [];
      const logDescarga = (...partes) => log(`conversación ${idConversation}:`, ...partes);
      await sincronizarArchivos({ rutas, contexto, estado, descargar: (u) => synerlink.descargar(u), log: logDescarga, fallos: fallosDescarga });
      const adjuntosRel = await bajarAdjuntos({ rutas, mensajes: lote, descargar: (u) => synerlink.descargar(u), log: logDescarga, fallos: fallosDescarga });
      // Bandeja en el workspace (2026-11-12): image/pdf de openclaw solo abren el workspace del agente;
      // se copian ahí los adjuntos y los PDF llevan su texto extraído (openclaw/bandeja.mjs).
      const bandeja = dirBandeja(oc.outbox, oc.prefijo);
      try { podarBandeja(bandeja); } catch {}
      const adjuntos = await copiarABandeja({ adjuntos: adjuntosRel.map((r) => path.join(rutas.cwd, r)), dir: bandeja, idConversation, binOpenclaw: oc.bin, log: (m) => log(`conversación ${idConversation}: ${m}`) });
      writeFileSync(rutas.vinculados, textoVinculados(contexto), { mode: 0o600 });
      writeFileSync(rutas.cronograma, textoCronograma(contexto), { mode: 0o600 });
      // Multiagente (2026-10-29): historial del hilo (también lo de otros asistentes).
      escribirHilo(rutas, contexto, 0o600);
      limpiarPropuestas(rutas);
      clearOutgoingMatrices(rutas);
      // Project note in the agent's vault (vault-proyectos.mjs): current «Estado» to ./contexto.
      const vault = prepareVaultTurn({ dir: cfg.vaultProyectos?.dir, rutas, contexto });

      // Código (2026-11-06): solo perfil «desarrollo» y proyecto con nivel desarrollo (politica.mjs).
      // Cualquier falla deja el turno SIN código (y se dice), nunca con más permisos.
      let bloqueCodigo = '';
      let avisoCodigo = '';
      if (!esNegocio(cfg) && politicaDelTurno) {
        try {
          const pol = await politicaDelTurno({ cfg, synerlink, idConversation, idProject: contexto.project.idProject });
          if (pol.api?.estado === 'error') log(`conversación ${idConversation}: no se pudo leer la política (${pol.api.error}); turno sin código.`);
          const jsonCodigo = jsonParaCodigo(pol.politica, pol.archivo, contexto.project.idProject);
          const codigo = jsonCodigo ? prepararCodigo({ cfg, jsonCodigo, rutas, idProject: contexto.project.idProject, idConversation, projectName: contexto.project.name }) : null;
          if (codigo) {
            bloqueCodigo = codigo.bloque;
            log(`conversación ${idConversation}: código ${codigo.worktrees.map((w) => `${w.nombre}@${w.rama}`).join(', ')}; token ${codigo.tokenListo ? 'sí' : 'NO (sin push ni PR)'}; PR solo a testing, sin pases.`);
          } else if (pol.politica?.nivel >= 1) {
            bloqueCodigo = pol.bloque ?? '';
          }
        } catch (e) {
          log(`conversación ${idConversation}: no se pudo preparar el acceso al código, el turno va sin él:`, e.message);
          avisoCodigo = '_Nota: no pude preparar el acceso al código del proyecto en este turno; respondí sin él. Tecnología quedó con el registro._\n\n';
        }
      }

      // What the agent shares with the person who writes: digest, tools and an own session (person-turn.mjs).
      const personLog = (m) => log(`conversación ${idConversation}: ${m}`);
      const keyOf = (sessionId) => claveSesion({ prefijo: oc.prefijo, idConversation, sessionId });
      const copy = (from, to) => copier({ bin: oc.bin, perfil: oc.perfil, from: claveCompleta(oc.agente, keyOf(from)), to: claveCompleta(oc.agente, keyOf(to)) });
      person = await openPersonTurn({
        cfg, estado, synerlink, broker: personBroker, idConversation, viewer, batch: lote, history: contexto.conversation?.history, cwd: rutas.cwd, log: personLog,
        keepBase: async () => {
          const first = estado.sesionDe(idConversation);
          const sessionId = randomUUID();
          return !oc.local && !first.nueva && (await copy(first.id, sessionId)) ? { sessionId } : null;
        },
      });
      const base = estado.baseFor(idConversation, viewer);
      if (base) {
        const sessionId = randomUUID();
        if (await copy(base.sessionId, sessionId)) estado.inherit(idConversation, viewer, sessionId);
        else personLog('the thread memory was not copied for another member; the last messages go instead.');
      }
      const sesion = estado.sesionDe(idConversation, viewer);
      const clave = keyOf(sesion.id);
      const completa = claveCompleta(oc.agente, clave);
      const encabezado = textoEncabezadoOpenclaw({
        agente: cfg.agenteNombre ?? cfg.agente,
        enfoque: cfg.enfoque,
        contexto,
        rutas,
        idConversation,
        topeMs: cfg.timeoutTurnoMs,
        avisoMs: cfg.avisoProgresoMs ?? 0,
        archivar: Boolean(archivador),
        outbox: oc.outbox,
        bloquePdf: cfg.pdf?.habilitado ? textoPdfOpenclaw({ disponible: Boolean(chromePdf), recursos, trabajo: rutas.trabajo }) : '',        bloqueCodigo,
        // Interim progress messages + device of the person (chat-style.mjs, 2026-12-04).
        chatStyleBlock: [chatStyleRules({ interim: interimOn }), deviceHeaderLine(lote)].filter(Boolean).join('\n'),
      });
      const avisoDescargas = textoFallosDescarga(fallosDescarga).trim();
      const bloqueVault = vault.ok ? vaultHeaderText({ file: vault.file, trabajo: rutas.trabajo, contexto: rutas.contexto }).trim() : '';
      const encabezadoTurno = [encabezado, bloqueVault, avisoDescargas, person.block.trim(), codeLine(person.code), turnReferenceLine(idConversation, lote).trim()].filter(Boolean).join('\n\n');
      mkdirSync(rutas.puente, { recursive: true, mode: 0o700 });
      archivoMensaje = path.join(rutas.puente, `mensaje-${process.pid}-${idConversation}.txt`);
      // Recuperación al reiniciar: sesión NUEVA de un hilo que ya tenía mensajes (no tras /clear).
      const recuperacion = sesion.nueva && !sesion.sinRecuperar ? bloqueRecuperacion(contexto, ids, { rutaHilo: rutas.hilo, after: estado.clearedUpTo(idConversation) }) : estado.isSplit(idConversation) ? newsBlock(contexto, ids, estado.seenBy(idConversation, viewer), { rutaHilo: rutas.hilo }) : '';
      if (recuperacion && sesion.nueva) log(`conversación ${idConversation}: sesión nueva con historial previo; se inyecta la recuperación (${recuperacion.length} caracteres).`);
      writeFileSync(archivoMensaje, armarMensajeOpenclaw({ encabezado: recuperacion ? `${encabezadoTurno}\n\n${recuperacion}` : encabezadoTurno, lote, adjuntos }), { mode: 0o600 });

      // Indicador: lo que esté mostrando ahora (los avisos y el latido lo conservan).
      let indicador = { state: 'thinking', label: '🧠 Pensando su respuesta…' };
      const publicar = (conv, state, label, tasks) => {
        if (label) indicador = { state, label };
        return synerlink.estado(conv, state, label, tasks);
      };
      await publicar(idConversation, 'thinking', indicador.label).catch(() => null);
      // Interim messages: the `AVANCE:` lines the agent writes while it works. The openclaw CLI only
      // returns the final text, and the Gateway `agent` stream carries no text, so the bridge polls
      // the session history (chat.history, read scope) while the turn runs. Same caps as Claude Code.
      progress = createProgressPublisher({
        enabled: interimOn && Boolean(leerSesionGateway) && !oc.local && Boolean(synerlink.avisar),
        publish: async (phrase) => {
          await synerlink.avisar(idConversation, phrase, indicador.state, indicador.label);
          log(`conversación ${idConversation}: interim message published.`);
        },
        log: (m) => log(`conversación ${idConversation}: ${m}`),
      });
      supervisor = crearSupervisor({
        intervaloAvisoMs: cfg.avisoProgresoMs ?? 0,
        alAviso: async (ms) => {
          await synerlink.avisar(idConversation, textoAvisoProgreso({ transcurridoMs: ms, topeMs: cfg.timeoutTurnoMs, actividad: indicador.label }), indicador.state, indicador.label);
          log(`conversación ${idConversation}: aviso de progreso (${duracionLegible(ms)}).`);
        },
        alLatido: () => synerlink.estado(idConversation, indicador.state, indicador.label),
      });
      // Indicador fino por el Gateway (no aplica con --local ni con perfil propio sin Gateway).
      if (observar && oc.actividad && !oc.local) {
        try {
          observador = await observar({ agentId: oc.agente, sessionKey: completa, conversationId: idConversation, publicar, log, openclawBin: oc.bin });
          if (!observador?.conectado) log(`conversación ${idConversation}: indicador fino sin Gateway; queda el básico.`);
        } catch (e) {
          observador = null;
          log(`conversación ${idConversation}: no se pudo abrir el indicador fino: ${e.message}`);
        }
      }

      const args = armarArgumentosOpenclaw({
        perfil: oc.perfil,
        agente: oc.agente,
        clave,
        archivoMensaje,
        timeoutS: Math.ceil(cfg.timeoutTurnoMs / 1000) + MARGEN_TIMEOUT_OPENCLAW_S,
        local: oc.local,
      });
      try {
        writeFileSync(path.join(rutas.puente, 'ultimo-comando.json'), JSON.stringify({ ts: new Date().toISOString(), bin: oc.bin, args }, null, 2), { mode: 0o600 });
      } catch {}
      log(`conversación ${idConversation}: turno openclaw (${completa}${sesion.nueva ? ', sesión nueva' : ''}).`);
      observador?.armar?.();
      if (interimOn && leerSesionGateway && !oc.local) {
        stopProgressPoll = startProgressPoll({ read: () => leerSesionGateway(completa), sinceMs: inicio, progress, intervalMs: oc.avancePollMs ?? PROGRESS_POLL_MS, log: (m) => log(`conversación ${idConversation}: ${m}`) });
      }
      const correrTurno = (timeoutMs) =>
        correr({
          bin: oc.bin,
          args,
          env: entornoOpenclaw(process.env, oc.bin),
          cwd: rutas.cwd,
          timeoutMs,
          alAbortar: oc.local ? async () => {} : () => abortar({ bin: oc.bin, perfil: oc.perfil, clave: completa }),
        });
      let r;
      let s;
      let abortado;
      try {
        r = await correrTurno(cfg.timeoutTurnoMs);
        s = leerSalidaOpenclaw(r.salida);
        abortado = r.abortado;
        // Error del asistente (no corte por tiempo): UN reintento automático en la MISMA sesión, con
        // una nota para retomar sin repetir la espera que lo tumbó (2026-11-10, Kepler, gh --watch →
        // OPENCLAW_DIRECT_ABORT). Sin reintento si es credencial/cuota o si ya no queda tiempo.
        const restanteMs = cfg.timeoutTurnoMs - (ahora() - inicio);
        const detalle = `${s.error ?? ''} ${String(r.stderr ?? '').slice(-600)}`;
        if (!abortado && (!s.ok || !r.salida) && !errorSinReintento(detalle) && restanteMs > 120000) {
          log(`conversación ${idConversation}: turno con error (código ${r.codigo}; ${s.error ?? 'sin salida JSON'}; ${String(r.stderr ?? '').slice(-300).replace(/\s+/g, ' ')}); reintento automático (una vez).`);
          await synerlink.avisar(idConversation, '🔁 Tuve un error del asistente mientras trabajaba en su pedido. Reintento automáticamente una vez desde donde quedé; no tiene que volver a escribir.', indicador.state, indicador.label).catch(() => null);
          await new Promise((res) => setTimeout(res, cfg.reintentoEsperaMs ?? 15000));
          writeFileSync(archivoMensaje, armarMensajeOpenclaw({ encabezado: `${encabezadoTurno}\n\n${PROMPT_REINTENTO_ERROR}`, lote, adjuntos }), { mode: 0o600 });
          r = await correrTurno(Math.max(60000, cfg.timeoutTurnoMs - (ahora() - inicio)));
          s = leerSalidaOpenclaw(r.salida);
          abortado = r.abortado;
        }
      } finally {
        await observador?.cerrar?.().catch?.(() => null);
        await stopProgressPoll?.();
        stopProgressPoll = null;
      }

      // Cedió el turno a un sub-agente: se espera su resultado DENTRO de este turno.
      if (!abortado && s.ok && (s.cedio || (!s.texto && s.lanzo)) && leerSesionGateway && anunciosPendientes && !oc.local) {
        indicador = { state: 'thinking', label: '⏳ Trabajando en segundo plano…' };
        await synerlink.estado(idConversation, indicador.state, indicador.label).catch(() => null);
        log(`conversación ${idConversation}: el agente cedió el turno; espero el resultado.`);
        const texto = await esperarAnuncio({ clave: completa, desdeMs: inicio, hastaMs: inicio + cfg.timeoutTurnoMs, leer: leerSesionGateway, anunciosPendientes, ahora });
        if (texto) s = { ...s, texto };
        else {
          abortado = 'tiempo agotado';
          await abortar({ bin: oc.bin, perfil: oc.perfil, clave: completa }).catch(() => null);
        }
      }
      // Texto COMPLETO del turno (lo escrito antes de cada herramienta también), por el Gateway.
      if (!abortado && s.ok && leerSesionGateway && !oc.local) {
        try {
          const ses = await leerSesionGateway(completa);
          const completo = textoDelTurno(ses.messages, textoDeMensaje);
          if (completo && completo.length > (s.texto ?? '').replace(/^\s*MEDIA:.*$/gm, '').trim().length) s = { ...s, texto: unirConMedios(completo, s.texto) };
        } catch (e) {
          log(`conversación ${idConversation}: no se pudo leer el turno completo (queda el texto final): ${e.message}`);
        }
      }
      // La sesión existe en openclaw desde que el turno arrancó: «continúa» retoma la misma.
      if (r.salida || abortado) estado.marcarIniciada(idConversation, sesion.id, viewer);
      await supervisor.detener();
      // Interim messages in flight go out BEFORE the final answer; their lines are not repeated in it.
      await progress?.flush();
      if (s?.texto) s = { ...s, texto: finalAnswerText(s.texto) };
      const transcurridoMs = ahora() - inicio;
      const archivos = () => archivosDelTurno({ cwd: rutas.cwd, escaneados: archivosModificadosDesde(rutas.trabajo, inicio, { base: rutas.cwd, excluir: [path.basename(rutas.propuestas)] }) });

      let cuerpo;
      let adjuntosSalida = [];
      if (abortado) {
        cuerpo = textoCorte({ motivo: 'tiempo', transcurridoMs, topeMs: cfg.timeoutTurnoMs, ultimoTexto: s.texto || null, archivos: archivos() });
        log(`conversación ${idConversation}: turno cortado por tiempo tras ${duracionLegible(transcurridoMs)}.`);
      } else if (!s.ok || !r.salida) {
        const lista = archivos();
        cuerpo = s.texto || lista.length ? textoCorte({ motivo: 'error', transcurridoMs, ultimoTexto: s.texto || null, archivos: lista }) : TEXTO_ERROR_FINAL;
        log(`conversación ${idConversation}: turno con error (código ${r.codigo}; ${s.error ?? 'sin salida JSON'}; ${String(r.stderr ?? '').slice(-300).replace(/\s+/g, ' ')}).`);
      } else {
        cuerpo = s.texto || '_(El asistente terminó sin texto.)_';
        if (cfg.pdf?.habilitado) {
          try {
            const conv = await convertirMarcasPdf(cuerpo, {
              cwd: rutas.cwd,
              trabajo: rutas.trabajo,
              lecturas: [rutas.trabajo, rutas.adjuntos, rutas.contexto, rutas.archivos, ...recursos],
              chrome: chromePdf,
              timeoutMs: cfg.pdf?.timeoutMs,
              convertir: async (o) => {
                await synerlink.estado(idConversation, 'tool', 'Generando el PDF…').catch(() => null);
                return convertirPdf(o);
              },
              log: (m) => log(`conversación ${idConversation}: ${m}`),
            });
            cuerpo = conv.texto;
          } catch (e) {
            log(`conversación ${idConversation}: error al convertir a PDF:`, e.message);
          }
        }
        // Lo que dejó en el outbox de su chat pasa a ./trabajo; luego la validación de siempre.
        cuerpo = recogerOutbox(cuerpo, { outbox: oc.outbox, trabajo: rutas.trabajo, log: (m) => log(`conversación ${idConversation}: ${m}`) });
        const prep = await prepararAdjuntos(cuerpo, { cwd: rutas.cwd, trabajo: rutas.trabajo, excluir: [path.basename(rutas.propuestas)], log: (m) => log(`conversación ${idConversation}: ${m}`) });
        cuerpo = prep.texto;
        adjuntosSalida = prep.archivos;
      }

      // Propuestas del cronograma: con la llave del PUENTE, pendientes de confirmación.
      let notas = '';
      const prop = leerPropuestas(rutas);
      if (prop.error) log(`conversación ${idConversation}: ${prop.error}`);
      if (s.ok && !abortado && prop.items.length > 0) {
        try {
          const res = await synerlink.proponer(idConversation, prop.items);
          const n = res?.creadas?.length ?? 0;
          const m = res?.rechazadas?.length ?? 0;
          if (n > 0) notas += `\n\n📌 Dejé ${n === 1 ? '1 propuesta' : `${n} propuestas`} en el **Cronograma** del proyecto. Nada cambia hasta que un dueño o editor la${n === 1 ? '' : 's'} confirme.`;
          if (m > 0) notas += `\n\n⚠️ ${m === 1 ? '1 propuesta no se pudo registrar' : `${m} propuestas no se pudieron registrar`}: ${res.rechazadas.map((x) => x.error).slice(0, 3).join(' · ')}`;
        } catch (e) {
          log(`conversación ${idConversation}: no se pudieron entregar las propuestas:`, e.message);
          notas = '\n\n⚠️ No pude registrar mis propuestas en el Cronograma por un error. Intente de nuevo.';
        }
      }
      // Matrices the model left in ./trabajo/matrices/: created or updated in the project (bridge key).
      const outgoing = readOutgoingMatrices(rutas);
      for (const w of outgoing.warnings) log(`conversación ${idConversation}: matriz: ${w}`);
      if (s.ok && !abortado && (outgoing.files.length > 0 || outgoing.warnings.length > 0)) {
        let uploaded = [];
        if (outgoing.files.length > 0) {
          try {
            uploaded = (await synerlink.uploadMatrices(idConversation, outgoing.files))?.results ?? [];
          } catch (e) {
            log(`conversación ${idConversation}: no se pudieron subir las matrices:`, e.message);
            uploaded = outgoing.files.map((f) => ({ fileName: f.name, ok: false, error: e.detalle ?? 'error del servidor' }));
          }
        }
        notas += matricesNote(uploaded, outgoing.warnings);
      }
      cuerpo = avisoCodigo + cuerpo.slice(0, MAX_RESPUESTA - notas.length - avisoCodigo.length) + notas;

      if (archivador && adjuntosSalida.length > 0) {
        await synerlink.estado(idConversation, 'tool', 'Archivando en el proyecto…').catch(() => null);
        const nota = await archivador.archivar(idConversation, adjuntosSalida);
        if (nota) cuerpo = `${cuerpo.slice(0, Math.max(0, MAX_RESPUESTA - nota.length - 2))}\n\n${nota}`;
      }
      if (adjuntosSalida.length > 0) {
        try {
          await synerlink.responderConArchivos(idConversation, cuerpo, adjuntosSalida);
          log(`conversación ${idConversation}: respuesta con ${adjuntosSalida.length} adjunto(s): ${adjuntosSalida.map((a) => `${a.nombre} (${a.bytes} B)`).join(', ')}.`);
        } catch (e) {
          log(`conversación ${idConversation}: no se pudieron subir los adjuntos, se publica sin ellos:`, e.message);
          await synerlink.responder(idConversation, `${cuerpo}\n\n⚠️ No pude subir ${adjuntosSalida.length === 1 ? 'el archivo' : 'los archivos'} (${adjuntosSalida.map((a) => a.nombre).join(', ')}) por un error al guardarlos. Intente de nuevo en unos minutos.`);
        }
      } else {
        await synerlink.responder(idConversation, cuerpo);
      }

      // The project note in the agent's vault is updated after the reply; it never blocks it.
      if (vault.ok && s.ok && !abortado) {
        dropPrivateNote(rutas.trabajo, person.file, personLog);
        const nota = updateProjectNote({ dir: cfg.vaultProyectos.dir, rutas, contexto, agent: cfg.agenteNombre ?? cfg.agente, idConversation, lote, reply: replyForNote(person, cuerpo) });
        if (!nota.ok || nota.reason) log(`conversación ${idConversation}: project note in the vault: ${nota.ok ? 'updated' : 'NOT updated'}${nota.reason ? ` (${nota.reason})` : ''}.`);
        if (nota.ok && cfg.vaultProyectos.engram) {
          const mem = await saveProjectToEngram({ engram: cfg.vaultProyectos.engram, file: nota.file });
          if (!mem.ok) log(`conversación ${idConversation}: project memory in engram NOT saved (${mem.reason}).`);
        }
      }

      estado.markSeen(idConversation, viewer, { upTo: Math.max(0, ...ids), own: published });
      if (s.ok && !abortado) person.done();

      if (s.tokens) {
        const reporte = {
          idConversation,
          sessionId: sesion.id,
          models: s.modelos,
          apiMessages: 1,
          apiMessagesSubagents: 0,
          tokens: s.tokens,
          turnStartedAt: new Date(inicio).toISOString(),
          turnEndedAt: new Date(ahora()).toISOString(),
        };
        registrarConsumoLocal(cfg.hilosDir, { ...reporte, runner: 'openclaw', sessionKey: completa, idProject: contexto.project.idProject, costoUsd: s.costoUsd, mensajes: ids.length });
        const total = s.tokens.input + s.tokens.cacheCreation + s.tokens.cacheRead + s.tokens.output;
        if (total > 0) await synerlink.consumo(reporte).catch((e) => log('no se pudo reportar el consumo:', e.message));
      }
      // Cupo del token del agente (cuota.mjs): openclaw no trae rate_limit_event, se sondea al cerrar el turno.
      if (medidor?.trasTurno) void medidor.trasTurno().catch(() => null);
    } catch (err) {
      if (err?.status === 404) {
        // Conversación eliminada (2026-10-29), proyecto archivado o agente retirado: se deja de atender.
        log(`conversación ${idConversation}: ya no está disponible (404): se deja de atender.`);
      } else {
        log(`conversación ${idConversation}: error atendiendo el turno:`, err?.message ?? err);
        await synerlink.responder(idConversation, 'No pude atender el mensaje por un error del puente. Tecnología ya quedó con el registro.').catch(() => null);
      }
    } finally {
      await stopProgressPoll?.();
      await supervisor?.detener().catch(() => null);
      if (archivoMensaje) rmSync(archivoMensaje, { force: true });
      try {
        person?.close();
      } catch {}
      // ack al final (con ack=false en la bandeja): si el puente se cae a mitad, el mensaje vuelve.
      await synerlink.confirmar(ids).catch((e) => log('no se pudo confirmar:', e.message));
      await synerlink.estado(idConversation, 'idle', null, []).catch(() => null);
    }
  }

  /** «Sugerir equipo» usa `claude -p`: con openclaw no aplica, y se dice para no dejar la pantalla esperando. */
  async function sugerirEquipo(pedido) {
    await synerlink
      .entregarSugerencia(pedido?.idRequest, { error: 'Este asistente trabaja con su propio motor (openclaw) y no arma equipos de subagentes sugeridos. Use el proyecto sin equipo.' })
      .catch((e) => log(`pedido de equipo ${pedido?.idRequest}: no se pudo responder:`, e.message));
  }

  return { atender, sugerirEquipo };
}

/** How often the openclaw runner reads the session history for `AVANCE:` lines while a turn runs. */
export const PROGRESS_POLL_MS = 8_000;

/**
 * Polls the openclaw session history while the turn runs and offers the text of each assistant
 * message written since `sinceMs` to the interim publisher (which keeps the caps and dedupe).
 * One read at a time; read errors are logged once and ignored. Returns an async stop function.
 */
export function startProgressPoll({ read, sinceMs, progress, intervalMs = PROGRESS_POLL_MS, log = () => {} }) {
  let busy = false;
  let stopped = false;
  let warned = false;
  let running = Promise.resolve();
  const tick = () => {
    if (busy || stopped) return;
    busy = true;
    running = (async () => {
      try {
        const session = await read();
        for (const m of Array.isArray(session?.messages) ? session.messages : []) {
          if (m?.role !== 'assistant') continue;
          const ts = Number(m?.__openclaw?.recordTimestampMs ?? m?.timestamp ?? 0);
          if (!ts || ts < sinceMs) continue;
          const text = textoDeMensaje(m);
          if (text) progress.offer(text);
        }
      } catch (e) {
        if (!warned) log(`interim messages: could not read the session (${e?.message ?? e}).`);
        warned = true;
      } finally {
        busy = false;
      }
    })();
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
}
