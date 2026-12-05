/**
 * CHAT STYLE (2026-12-04, Nicolás Rivera, SynerLink conv 1 msgs 47272/47274).
 *
 * Two things, for EVERY agent and every project turn (Claude Code and openclaw):
 *   1. Live progress as REAL chat messages: at the start of a task that takes more than a few
 *      seconds the agent sends one short first-person message saying what it will do, and at most
 *      1-3 progress messages per turn, then the answer. In a bridge the model cannot call the
 *      channel `reply` tool, so it writes a line `AVANCE: <short phrase>` in an intermediate text
 *      and the bridge publishes it at once as its own chat message (createProgressPublisher).
 *      Those lines are stripped from the final answer (stripProgressLines).
 *   2. Device-aware replies: SynerLink stamps each person message with `device`
 *      ('mobile' | 'desktop' | null). The turn header says which one the person used last.
 *
 * Switch: HILOS_AVANCE_EN_CHAT=no turns off the interim publication (the rules then ask for a
 * single final answer). Pure module: no network, no process; the callers inject `publish`.
 */

/** Max interim messages per turn. */
export const PROGRESS_MAX_PER_TURN = 3;
/** Minimum gap between two interim messages; extras are dropped (never queued). */
export const PROGRESS_MIN_GAP_MS = 15_000;
/** Max length of one interim message. */
export const PROGRESS_MAX_CHARS = 300;

const PROGRESS_LINE = /^[ \t]*AVANCE:[ \t]*(.*)$/;

/** Spanish label of a device value from SynerLink, or null when unknown. */
export function deviceLabel(device) {
  if (device === 'mobile') return 'celular';
  if (device === 'desktop') return 'computador';
  return null;
}

/** Device of the LATEST person message of the batch that carries one (agents and system: skipped). */
export function latestPersonDevice(batch) {
  const list = Array.isArray(batch) ? batch : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (!m || m.author?.kind === 'agent' || m.author?.kind === 'system' || m.role === 'system' || m.role === 'agent') continue;
    const label = deviceLabel(m.device);
    if (label) return label;
  }
  return null;
}

/** Header line with the device of the person, or '' when SynerLink did not send it. */
export function deviceHeaderLine(batch) {
  const label = latestPersonDevice(batch);
  return label ? `- Dispositivo de la persona: ${label}.` : '';
}

/**
 * Chat style rules for the system header of every turn. `interim` = the bridge publishes
 * `AVANCE:` lines (HILOS_AVANCE_EN_CHAT on).
 */
export function chatStyleRules({ interim = true } = {}) {
  const progress = interim
    ? [
        '  - Avance en vivo: si la tarea le toma más de unos segundos, antes de empezar escriba en una línea sola `AVANCE: <frase corta>` en primera persona, diciendo qué va a hacer (por ejemplo `AVANCE: Voy a revisar las facturas de noviembre en SAP.`), y siga trabajando. El puente publica esa línea de inmediato como un mensaje aparte en el hilo.',
        `  - En tareas largas puede escribir otra línea \`AVANCE:\` en un hito importante. Máximo ${PROGRESS_MAX_PER_TURN} por turno, cortas, sin repetir lo mismo; el puente descarta las que pasen del tope o lleguen muy seguidas. Después entregue la respuesta final (sin líneas \`AVANCE:\`).`,
      ]
    : ['  - En este hilo solo se publica su respuesta final: no escriba mensajes de avance.'];
  return [
    '- ESTILO DE RESPUESTA EN EL CHAT (regla de Nicolás Rivera para todos los agentes):',
    ...progress,
    '  - Dispositivo: el turno indica si la persona escribe desde un celular o un computador.',
    '    - Celular: respuestas cortas, con lo esencial primero. Si el contenido es largo, use 2 a 4 bloques cortos con subtítulo. Evite tablas anchas; use listas.',
    '    - Computador: un solo mensaje estructurado, con títulos y tablas cuando ayuden.',
    '    - Si no se indica el dispositivo, responda como en computador.',
  ].join('\n');
}

/** Phrases of the `AVANCE:` lines of a text, trimmed and capped (empty ones skipped). */
export function extractProgressLines(text) {
  if (typeof text !== 'string' || !text.includes('AVANCE:')) return [];
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = PROGRESS_LINE.exec(line);
    if (!m) continue;
    const phrase = m[1].trim().slice(0, PROGRESS_MAX_CHARS).trim();
    if (phrase) out.push(phrase);
  }
  return out;
}

/** The text without its `AVANCE:` lines (and without the blank lines they leave behind). */
export function stripProgressLines(text) {
  if (typeof text !== 'string' || !text.includes('AVANCE:')) return text;
  const kept = text.split(/\r?\n/).filter((line) => !PROGRESS_LINE.test(line));
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Final answer without `AVANCE:` lines. If nothing else is left (the model wrote only
 * progress lines), the phrases themselves are the answer so the person never gets an empty one.
 */
export function finalAnswerText(text) {
  if (typeof text !== 'string') return text;
  const stripped = stripProgressLines(text);
  if (stripped) return stripped;
  return extractProgressLines(text).join('\n\n') || text;
}

/**
 * Per-turn publisher of interim messages. `offer(text)` finds the `AVANCE:` lines of an
 * intermediate assistant text and publishes each new one through `publish(phrase)`, within the
 * caps: at most `maxPerTurn`, at least `minGapMs` apart, no duplicates. Extras are dropped,
 * never queued (a late progress message is noise). Never throws.
 */
export function createProgressPublisher({
  publish,
  enabled = true,
  maxPerTurn = PROGRESS_MAX_PER_TURN,
  minGapMs = PROGRESS_MIN_GAP_MS,
  now = Date.now,
  log = () => {},
} = {}) {
  const seen = new Set();
  let published = 0;
  let lastAt = -Infinity;
  let chain = Promise.resolve();

  const key = (phrase) => phrase.toLowerCase().replace(/\s+/g, ' ').trim();

  function offer(text) {
    if (!enabled || typeof publish !== 'function') return chain;
    for (const phrase of extractProgressLines(text)) {
      const k = key(phrase);
      if (seen.has(k)) continue;
      seen.add(k);
      if (published >= maxPerTurn) {
        log(`interim message dropped (cap of ${maxPerTurn} per turn).`);
        continue;
      }
      const t = now();
      if (t - lastAt < minGapMs) {
        log('interim message dropped (too soon after the previous one).');
        continue;
      }
      published += 1;
      lastAt = t;
      chain = chain.then(() => publish(phrase)).catch((e) => log(`interim message not published: ${e?.message ?? e}`));
    }
    return chain;
  }

  return {
    offer,
    get count() {
      return published;
    },
    /** Waits for the publications in flight (before posting the final answer, to keep the order). */
    flush: () => chain,
  };
}

/** Text blocks of a main-thread assistant event of Claude Code stream-json ('' for subagents). */
export function mainThreadAssistantText(event) {
  if (event?.type !== 'assistant' || event.parent_tool_use_id) return '';
  const content = Array.isArray(event.message?.content) ? event.message.content : [];
  return content
    .filter((c) => c?.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text)
    .join('\n');
}
