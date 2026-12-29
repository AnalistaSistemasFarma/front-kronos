import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crearPuente, verificarBandeja, verificarClaude } from '../src/puente.mjs';
import { Estado } from '../src/hilos.mjs';
import { validarPerfiles } from '../src/config.mjs';

test('no arranca con la llave del bot vivo (scope distinto de projects)', () => {
  assert.throws(() => verificarBandeja({ agent: { code: 'play' }, messages: [] }, 'play'), /scope/);
  assert.throws(() => verificarBandeja({ scope: 'projects', agent: { code: 'horus' } }, 'play'), /agente/);
  assert.doesNotThrow(() => verificarBandeja({ scope: 'projects', agent: { code: 'play' } }, 'play'));
});

test('no arranca con un claude que no soporta el modo restringido', () => {
  assert.throws(() => verificarClaude('claude', '--help --tools --session-id'), /restricted/);
});

function synerlinkFalso() {
  const llamadas = [];
  return {
    llamadas,
    estado: async (...a) => llamadas.push(['estado', ...a]),
    contexto: async (id) => ({
      project: {
        idProject: 7, name: 'Comex Latam', company: { companyName: 'ONE LATAM PHARMA' },
        profile: { key: 'sin-conectores', label: 'Sin conectores' }, instructions: 'Solo comex.', version: 'v1', files: [],
      },
      conversation: { id, title: 'x' },
    }),
    responder: async (...a) => llamadas.push(['responder', ...a]),
    proponer: async (id, items) => {
      llamadas.push(['proponer', id, items]);
      return { creadas: items.slice(0, 1).map((_, i) => 100 + i), rechazadas: items.slice(1).map((_, i) => ({ indice: i + 1, error: 'Tipo no permitido.' })) };
    },
    consumo: async (r) => llamadas.push(['consumo', r]),
    confirmar: async (ids) => llamadas.push(['confirmar', ids]),
    descargar: async () => Buffer.from(''),
  };
}

test('un turno: publica la respuesta, reporta consumo por hilo, confirma y deja el indicador en reposo', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'puente-'));
  const cfg = {
    hilosDir: dir, agente: 'play', agenteNombre: 'Play', maxConcurrencia: 2, timeoutTurnoMs: 5000,
    perfiles: validarPerfiles({}), instruccionesEn: 'system-prompt', claudeBin: 'claude',
    path: '/usr/bin', home: dir, configClaudeDir: path.join(dir, 'claude-config'), credencial: { tipo: 'api-key', valor: 'k' },
  };
  const s = synerlinkFalso();
  const corridas = [];
  const puente = crearPuente({
    cfg, synerlink: s, estado: new Estado(dir),
    correr: async (opts) => {
      corridas.push(opts);
      return { resultado: { ok: true, texto: 'Respuesta' }, sessionId: 'sesion-1', tokens: { input: 5, cacheCreation: 0, cacheRead: 0, output: 3 }, modelos: ['m'], apiMessages: 1 };
    },
  });
  puente.recibir([
    { id: 1, idConversation: 40, body: 'hola', author: { name: 'Silvia' }, conversation: { kind: 'project' } },
    { id: 2, idConversation: 40, body: 'otra', author: { name: 'Angye' }, conversation: { kind: 'project' } },
    { id: 3, idConversation: 41, body: 'x', conversation: { kind: 'direct' } }, // nunca debe pasar
  ]);
  // Un duplicado de la bandeja (ack=false) no se vuelve a encolar.
  assert.equal(puente.recibir([{ id: 1, idConversation: 40, body: 'hola', conversation: { kind: 'project' } }]), 0);
  await puente.cola.vacia();

  assert.equal(corridas.length, 1);
  assert.equal(corridas[0].cwd, path.join(dir, 'proyectos', '7', 'conversaciones', '40'));
  assert.match(corridas[0].prompt, /Silvia[\s\S]*Angye/);
  assert.ok(corridas[0].args.includes('--session-id'), 'primera vez: sesión nueva');
  const sistema = readFileSync(path.join(corridas[0].cwd, '.puente', 'sistema.md'), 'utf8');
  assert.match(sistema, /Solo comex\./);
  assert.ok(existsSync(path.join(dir, 'proyectos', '7', 'CLAUDE.md')));
  assert.deepEqual(JSON.parse(readFileSync(path.join(corridas[0].cwd, '.puente', 'mcp.json'), 'utf8')), { mcpServers: {} });

  const tipos = s.llamadas.map((l) => l[0]);
  assert.ok(tipos.includes('responder'));
  const consumo = s.llamadas.find((l) => l[0] === 'consumo')[1];
  assert.equal(consumo.idConversation, 40);
  assert.deepEqual(s.llamadas.find((l) => l[0] === 'confirmar')[1], [1, 2]);
  assert.deepEqual(s.llamadas.at(-1).slice(0, 3), ['estado', 40, 'idle']);
  assert.ok(existsSync(path.join(dir, 'consumo.jsonl')));

  // Segundo turno del mismo hilo: --resume con la sesión guardada.
  puente.recibir([{ id: 4, idConversation: 40, body: 'sigo', conversation: { kind: 'project' } }]);
  await puente.cola.vacia();
  const args2 = corridas[1].args;
  assert.equal(args2[args2.indexOf('--resume') + 1], corridas[0].args[corridas[0].args.indexOf('--session-id') + 1]);
});

test('perfil desconocido: no improvisa conectores, avisa en el hilo', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'puente-'));
  const s = synerlinkFalso();
  s.contexto = async () => ({ project: { idProject: 1, name: 'X', company: { companyName: 'Y' }, profile: { key: 'ryan', label: 'Ryan' }, files: [], version: 'v' } });
  let corrio = false;
  const puente = crearPuente({
    cfg: { hilosDir: dir, maxConcurrencia: 1, perfiles: validarPerfiles({}), timeoutTurnoMs: 1000 },
    synerlink: s, estado: new Estado(dir), correr: async () => { corrio = true; },
  });
  puente.recibir([{ id: 9, idConversation: 5, body: 'x', conversation: { kind: 'project' } }]);
  await puente.cola.vacia();
  assert.equal(corrio, false);
  assert.match(s.llamadas.find((l) => l[0] === 'responder')[2], /no está configurado/);
  assert.deepEqual(s.llamadas.find((l) => l[0] === 'confirmar')[1], [9]);
});

test('propuestas del turno: el puente las entrega con SU llave, borra el archivo y lo dice en la respuesta', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'puente-'));
  const cfg = {
    hilosDir: dir, agente: 'play', agenteNombre: 'Play', maxConcurrencia: 1, timeoutTurnoMs: 5000,
    perfiles: validarPerfiles({}), instruccionesEn: 'system-prompt', claudeBin: 'claude',
    path: '/usr/bin', home: dir, configClaudeDir: path.join(dir, 'claude-config'), credencial: { tipo: 'api-key', valor: 'k' },
  };
  const s = synerlinkFalso();
  let entornoDelModelo = null;
  const puente = crearPuente({
    cfg, synerlink: s, estado: new Estado(dir),
    correr: async (opts) => {
      entornoDelModelo = opts.env;
      // El modelo deja dos propuestas en ./trabajo (lo único que puede escribir).
      writeFileSync(path.join(opts.cwd, 'trabajo', 'propuestas-cronograma.json'), JSON.stringify([
        { kind: 'tarea_crear', tarea: { title: 'Revisar DIM', startDate: '2026-10-20' } },
        { kind: 'miembro_invitar', email: 'x@y.com', role: 'editor' },
      ]));
      return { resultado: { ok: true, texto: 'Le propongo una tarea.' }, sessionId: 's', tokens: null };
    },
  });
  puente.recibir([{ id: 9, idConversation: 40, body: 'organice', conversation: { kind: 'project' } }]);
  await puente.cola.vacia();
  const prop = s.llamadas.find((l) => l[0] === 'proponer');
  assert.ok(prop, 'entregó las propuestas');
  assert.equal(prop[1], 40);
  assert.equal(prop[2].length, 2);
  assert.equal(existsSync(path.join(dir, 'proyectos', '7', 'conversaciones', '40', 'trabajo', 'propuestas-cronograma.json')), false);
  const respuesta = s.llamadas.find((l) => l[0] === 'responder')[2];
  assert.match(respuesta, /Le propongo una tarea\.[\s\S]*Dejé 1 propuesta en el \*\*Cronograma\*\*[\s\S]*1 propuesta no se pudo registrar/);
  // El modelo nunca recibe la llave del puente.
  assert.ok(!JSON.stringify(entornoDelModelo ?? {}).includes('Bearer'));
});

test('memoria del bot (solo lectura): el turno lleva el índice en sistema.md y la copia en .puente/memoria; otro autor, no', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'puente-mem-'));
  const mem = mkdtempSync(path.join(tmpdir(), 'memory-'));
  writeFileSync(path.join(mem, 'MEMORY.md'), '- [Ramas y CI](tema-front-kronos-ramas-ci.md) — testing primero\n');
  writeFileSync(path.join(mem, 'tema-front-kronos-ramas-ci.md'), 'PR a testing; nunca --delete-branch.');
  const cfg = {
    hilosDir: dir, agente: 'horus', agenteNombre: 'Orus', maxConcurrencia: 2, timeoutTurnoMs: 5000,
    perfiles: validarPerfiles({}), instruccionesEn: 'system-prompt', claudeBin: 'claude',
    path: '/usr/bin', home: dir, configClaudeDir: path.join(dir, 'claude-config'), credencial: { tipo: 'api-key', valor: 'k' },
    memoriaDir: mem, memoriaLectores: ['nicolas.rivera@gsslatam.com'],
  };
  const corridas = [];
  const puente = crearPuente({
    cfg, synerlink: synerlinkFalso(), estado: new Estado(dir),
    correr: async (opts) => {
      corridas.push({ ...opts, sistema: readFileSync(path.join(opts.cwd, '.puente', 'sistema.md'), 'utf8'), copia: existsSync(path.join(opts.cwd, '.puente', 'memoria', 'tema-front-kronos-ramas-ci.md')) });
      return { resultado: { ok: true, texto: 'ok' }, sessionId: 's', tokens: { input: 1, cacheCreation: 0, cacheRead: 0, output: 1 }, modelos: ['m'], apiMessages: 1 };
    },
  });
  puente.recibir([{ id: 1, idConversation: 50, body: '¿cómo paso un cambio a testing?', author: { kind: 'user', name: 'Nicolás', email: 'nicolas.rivera@gsslatam.com' }, conversation: { kind: 'project' } }]);
  await puente.cola.vacia();
  assert.match(corridas[0].sistema, /Su memoria \(la misma de Orus/);
  assert.match(corridas[0].sistema, /tema-front-kronos-ramas-ci\.md/);
  assert.ok(corridas[0].copia);
  // Sin código vinculado, no va el resumen del flujo de pases.
  assert.doesNotMatch(corridas[0].sistema, /Resumen del flujo de pases/);
  puente.recibir([{ id: 2, idConversation: 50, body: 'hola', author: { kind: 'user', name: 'Otra', email: 'otra@gsslatam.com' }, conversation: { kind: 'project' } }]);
  await puente.cola.vacia();
  assert.match(corridas[1].sistema, /NO tiene su memoria/);
  assert.doesNotMatch(corridas[1].sistema, /tema-front-kronos-ramas-ci\.md/);
  assert.equal(corridas[1].copia, false);
});

test('error del asistente (Claude Code): UN reintento automático; sesión arrancada → --resume con nota; credencial: sin reintento', async () => {
  const base = (dir, extra = {}) => ({
    hilosDir: dir, agente: 'play', agenteNombre: 'Play', maxConcurrencia: 1, timeoutTurnoMs: 600_000, reintentoEsperaMs: 0,
    perfiles: validarPerfiles({}), instruccionesEn: 'system-prompt', claudeBin: 'claude',
    path: '/usr/bin', home: dir, configClaudeDir: path.join(dir, 'claude-config'), credencial: { tipo: 'api-key', valor: 'k' }, ...extra,
  });
  const dir = mkdtempSync(path.join(tmpdir(), 'puente-'));
  const s = synerlinkFalso();
  s.avisar = async (...a) => s.llamadas.push(['avisar', ...a]);
  const corridas = [];
  const puente = crearPuente({
    cfg: base(dir), synerlink: s, estado: new Estado(dir),
    correr: async (opts) => {
      corridas.push(opts);
      if (corridas.length === 1) return { init: true, codigo: 1, resultado: { ok: false, subtipo: 'error_during_execution', texto: '' }, stderr: 'API Error: 500' };
      return { init: true, resultado: { ok: true, texto: 'Listo tras reintentar.' }, tokens: { input: 1, cacheCreation: 0, cacheRead: 0, output: 1 }, modelos: ['m'], apiMessages: 1 };
    },
  });
  puente.recibir([{ id: 1, idConversation: 40, body: 'revise el PR', author: { name: 'N' }, conversation: { kind: 'project' } }]);
  await puente.cola.vacia();
  assert.equal(corridas.length, 2);
  assert.ok(corridas[1].args.includes('--resume'), 'la sesión ya arrancó: se retoma');
  assert.match(corridas[1].prompt, /NOTA DEL PUENTE \(reintento automático\)/);
  assert.match(corridas[1].prompt, /revise el PR/);
  assert.ok(s.llamadas.some((l) => l[0] === 'avisar' && /Reintento automáticamente/.test(l[2])));
  assert.match(s.llamadas.find((l) => l[0] === 'responder')[2], /Listo tras reintentar/);

  const dir2 = mkdtempSync(path.join(tmpdir(), 'puente-'));
  const s2 = synerlinkFalso();
  let n2 = 0;
  const p2 = crearPuente({
    cfg: base(dir2), synerlink: s2, estado: new Estado(dir2),
    correr: async () => { n2 += 1; return { codigo: 1, resultado: { ok: false, subtipo: 'error', texto: 'Invalid API key · Please run /login' }, stderr: '' }; },
  });
  p2.recibir([{ id: 2, idConversation: 41, body: 'x', author: { name: 'N' }, conversation: { kind: 'project' } }]);
  await p2.cola.vacia();
  assert.equal(n2, 1, 'credencial: no reintenta');
});

test('lost session: an errored result with "No conversation found" opens a new session and retries once', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'puente-'));
  const cfg = {
    hilosDir: dir, agente: 'play', agenteNombre: 'Play', maxConcurrencia: 1, timeoutTurnoMs: 600000, reintentoEsperaMs: 1,
    perfiles: validarPerfiles({}), instruccionesEn: 'system-prompt', claudeBin: 'claude',
    path: '/usr/bin', home: dir, configClaudeDir: path.join(dir, 'claude-config'), credencial: { tipo: 'api-key', valor: 'k' },
  };
  const s = synerlinkFalso();
  const runs = [];
  const bridge = crearPuente({
    cfg, synerlink: s, estado: new Estado(dir),
    correr: async (opts) => {
      runs.push(opts.args);
      if (opts.args.includes('--resume')) {
        const lost = opts.args[opts.args.indexOf('--resume') + 1];
        return { codigo: 1, resultado: { ok: false, subtipo: 'error_during_execution', texto: '' }, stderr: `No conversation found with session ID: ${lost}`, tokens: null };
      }
      return { codigo: 0, resultado: { ok: true, texto: 'Done.' }, stderr: '', tokens: null };
    },
  });
  const message = (id) => ({ id, idConversation: 40, body: 'hi', conversation: { kind: 'project' } });
  const newId = (args) => args[args.indexOf('--session-id') + 1];

  bridge.recibir([message(1)]);
  await bridge.cola.vacia();
  bridge.recibir([message(2)]);
  await bridge.cola.vacia();

  assert.equal(runs.length, 3, 'first turn, failed resume, one retry');
  assert.equal(runs[1][runs[1].indexOf('--resume') + 1], newId(runs[0]));
  assert.ok(runs[2].includes('--session-id') && !runs[2].includes('--resume'));
  assert.notEqual(newId(runs[2]), newId(runs[0]));
  const answers = s.llamadas.filter((l) => l[0] === 'responder');
  assert.equal(answers.length, 2);
  assert.match(answers[1][2], /memoria nueva[\s\S]*Done\./);
});
