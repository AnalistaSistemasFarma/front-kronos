import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chatStyleRules,
  createProgressPublisher,
  deviceHeaderLine,
  deviceLabel,
  extractProgressLines,
  finalAnswerText,
  latestPersonDevice,
  mainThreadAssistantText,
  PROGRESS_MAX_CHARS,
  stripProgressLines,
} from '../src/chat-style.mjs';
import { armarPrompt, rutasDelHilo, textoSistema } from '../src/hilos.mjs';
import { armarMensajeOpenclaw, textoEncabezadoOpenclaw } from '../src/openclaw.mjs';
import { startProgressPoll } from '../src/atender-openclaw.mjs';
import { textoTiempoTurno } from '../src/progreso.mjs';

const project = {
  idProject: 21,
  name: 'Estilo de chat',
  company: { companyName: 'GSS' },
  profile: { label: 'Sin conectores' },
  files: [],
  schedule: { members: ['Nicolás Rivera'], tasks: [], requests: [] },
  links: { emails: [], requests: [] },
};
const context = { project, conversation: { id: 48, title: 'Prueba' } };

test('device: label, latest PERSON message of the batch, header line only when known', () => {
  assert.equal(deviceLabel('mobile'), 'celular');
  assert.equal(deviceLabel('desktop'), 'computador');
  assert.equal(deviceLabel(null), null);
  assert.equal(deviceLabel('tablet'), null);
  const batch = [
    { id: 1, device: 'desktop', author: { kind: 'user', name: 'Ana' } },
    { id: 2, device: 'mobile', author: { kind: 'user', name: 'Ana' } },
    // Another assistant and a system notice never decide the device.
    { id: 3, device: 'desktop', author: { kind: 'agent', name: 'Duo (asistente)' } },
    { id: 4, role: 'system', device: 'desktop', author: { kind: 'system' } },
  ];
  assert.equal(latestPersonDevice(batch), 'celular');
  assert.equal(deviceHeaderLine(batch), '- Dispositivo de la persona: celular.');
  assert.equal(deviceHeaderLine([{ id: 1, body: 'x', author: { name: 'N' } }]), '');
  assert.equal(deviceHeaderLine(undefined), '');
});

test('AVANCE lines: extracted trimmed and capped, stripped from the final answer', () => {
  const text = 'AVANCE: Voy a revisar las facturas de noviembre en SAP.\n\nTexto normal.\n  AVANCE:   \nAVANCE: ' + 'x'.repeat(400);
  const lines = extractProgressLines(text);
  assert.equal(lines.length, 2, 'the empty one is skipped');
  assert.equal(lines[0], 'Voy a revisar las facturas de noviembre en SAP.');
  assert.equal(lines[1].length, PROGRESS_MAX_CHARS);
  assert.equal(stripProgressLines(text), 'Texto normal.');
  assert.equal(stripProgressLines('Sin avances.'), 'Sin avances.');
  // A word "AVANCE:" in the middle of a line is not a progress line.
  assert.deepEqual(extractProgressLines('El AVANCE: va bien'), []);
  // Only progress lines: the phrases become the answer (never an empty message).
  assert.equal(finalAnswerText('AVANCE: Ya terminé la revisión.'), 'Ya terminé la revisión.');
  assert.equal(finalAnswerText('AVANCE: Reviso.\n\n## Resultado\n\nTodo bien.'), '## Resultado\n\nTodo bien.');
});

test('progress publisher: max 3 per turn, 15 s apart, no duplicates, extras dropped', async () => {
  let clock = 0;
  const published = [];
  const p = createProgressPublisher({ publish: async (x) => published.push(x), now: () => clock });
  p.offer('AVANCE: Voy a revisar SAP.');
  p.offer('AVANCE: Voy a revisar SAP.'); // the same event re-emitted
  clock = 5_000;
  p.offer('AVANCE: Demasiado pronto.'); // dropped: less than 15 s
  clock = 20_000;
  p.offer('AVANCE: Ya tengo las facturas, ahora cruzo los pagos.');
  clock = 40_000;
  p.offer('AVANCE: Armo el informe.');
  clock = 60_000;
  p.offer('AVANCE: Cuarto avance.'); // dropped: cap of 3
  await p.flush();
  assert.deepEqual(published, ['Voy a revisar SAP.', 'Ya tengo las facturas, ahora cruzo los pagos.', 'Armo el informe.']);
  assert.equal(p.count, 3);
});

test('progress publisher: disabled publishes nothing; a failing publish never throws', async () => {
  const published = [];
  const off = createProgressPublisher({ enabled: false, publish: async (x) => published.push(x) });
  off.offer('AVANCE: Algo.');
  await off.flush();
  assert.deepEqual(published, []);
  const logs = [];
  const failing = createProgressPublisher({ publish: async () => { throw new Error('HTTP 500'); }, log: (m) => logs.push(m) });
  failing.offer('AVANCE: Algo.');
  await failing.flush();
  assert.match(logs.join('\n'), /not published: HTTP 500/);
});

test('mainThreadAssistantText: main-thread text only (subagents and tools ignored)', () => {
  const ev = { type: 'assistant', message: { content: [{ type: 'text', text: 'AVANCE: Reviso.' }, { type: 'tool_use', name: 'Read', input: {} }] } };
  assert.equal(mainThreadAssistantText(ev), 'AVANCE: Reviso.');
  assert.equal(mainThreadAssistantText({ ...ev, parent_tool_use_id: 'x' }), '');
  assert.equal(mainThreadAssistantText({ type: 'user' }), '');
});

test('rules: interim variant explains AVANCE; disabled variant asks for one final answer; both talk about the device', () => {
  const on = chatStyleRules();
  assert.match(on, /AVANCE: <frase corta>/);
  assert.match(on, /Máximo 3 por turno/);
  assert.match(on, /Celular: respuestas cortas/);
  assert.match(on, /Computador: un solo mensaje estructurado/);
  assert.doesNotMatch(on, /[«»]/);
  const off = chatStyleRules({ interim: false });
  assert.doesNotMatch(off, /AVANCE:/);
  assert.match(off, /solo se publica su respuesta final/);
  assert.match(off, /Celular/);
  // The time block no longer asks for loose progress phrases in the final text.
  assert.match(textoTiempoTurno({ topeMs: 3_600_000 }), /líneas AVANCE:/); // english-check-ignore: parameters of legacy bridge functions
});

test('Claude Code system header: rules by default; the bridge block (rules + device) when given', () => {
  assert.match(textoSistema({ agente: 'Play', contexto: context, instruccionesEn: 'system-prompt' }), /ESTILO DE RESPUESTA EN EL CHAT/); // english-check-ignore: parameters of legacy bridge functions
  const s = textoSistema({ agente: 'Play', contexto: context, instruccionesEn: 'system-prompt', chatStyleBlock: `${chatStyleRules()}\n- Dispositivo de la persona: celular.` }); // english-check-ignore: parameters of legacy bridge functions
  assert.match(s, /Dispositivo de la persona: celular\./);
  assert.match(s, /AVANCE:/);
});

test('openclaw header: rules by default and the device line when given', () => {
  const rutas = rutasDelHilo('/area', 21, 48); // english-check-ignore: parameters of legacy bridge functions
  const t = textoEncabezadoOpenclaw({ agente: 'Duo', contexto: context, rutas, idConversation: 48, topeMs: 3_600_000 }); // english-check-ignore: parameters of legacy bridge functions
  assert.match(t, /ESTILO DE RESPUESTA EN EL CHAT/);
  const t2 = textoEncabezadoOpenclaw({ agente: 'Duo', contexto: context, rutas, idConversation: 48, topeMs: 3_600_000, chatStyleBlock: `${chatStyleRules({ interim: false })}\n- Dispositivo de la persona: computador.` }); // english-check-ignore: parameters of legacy bridge functions
  assert.match(t2, /Dispositivo de la persona: computador\./);
  assert.doesNotMatch(t2, /AVANCE:/);
});

test('per-message device: Claude prompt and openclaw message say where each person wrote from', () => {
  const batch = [
    { id: 1, body: 'Hola', device: 'mobile', author: { kind: 'user', name: 'Ana' } },
    { id: 2, body: 'Sin dato', author: { kind: 'user', name: 'Luis' } },
  ];
  const prompt = armarPrompt(batch, []);
  assert.match(prompt, /\*\*Ana\*\* escribió \(desde el celular\):\nHola/);
  assert.match(prompt, /\*\*Luis\*\* escribió:\nSin dato/);
  const msg = armarMensajeOpenclaw({ encabezado: 'E', lote: batch, cerco: 'MSG-x' }); // english-check-ignore: parameters of legacy bridge functions
  assert.match(msg, /miembro del proyecto; escribe desde el celular\)/);
  assert.match(msg, /De: Luis \(identidad autenticada por SynerLink; miembro del proyecto\)/);
});

test('openclaw poll: offers assistant texts written since the turn started; stop waits for the read', async () => {
  const offered = [];
  const since = 1_000;
  let reads = 0;
  const stop = startProgressPoll({
    read: async () => {
      reads += 1;
      return {
        messages: [
          { role: 'assistant', content: 'AVANCE: De un turno anterior.', __openclaw: { recordTimestampMs: 500 } },
          { role: 'user', content: 'AVANCE: lo escribió una persona', __openclaw: { recordTimestampMs: 2_000 } },
          { role: 'assistant', content: [{ type: 'text', text: 'AVANCE: Reviso el cronograma.' }], __openclaw: { recordTimestampMs: 2_000 } },
          { role: 'assistant', content: 'Sin marca de tiempo.' },
        ],
      };
    },
    sinceMs: since,
    progress: { offer: (t) => offered.push(t) },
    intervalMs: 5,
  });
  await new Promise((r) => setTimeout(r, 30));
  await stop();
  assert.ok(reads >= 1);
  assert.ok(offered.length >= 1);
  assert.ok(offered.every((t) => t === 'AVANCE: Reviso el cronograma.'));
});
