import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, decodeConfig, encodeConfig, parseMergeCommand } from '../src/hook-merge-testing.mjs';
import { hooksCodigo, permisosCodigo, textoCodigo, validarReposPorProyecto } from '../src/codigo.mjs';
import { jsonParaCodigo } from '../src/politica.mjs';

const config = { repos: [{ name: 'front-kronos', github: 'Org/front-kronos', testingBranch: 'testing', worktree: '/t/c1/codigo/front-kronos' }] };
const bash = (command, extra = {}) => ({ tool_name: 'Bash', tool_input: { command }, ...extra });
const pr = (over = {}) => () => ({ state: 'OPEN', isDraft: false, baseRefName: 'testing', headRefName: 'proyecto/48-c216', ...over });

test('merge hook: allows a merge into testing in the accepted form', () => {
  assert.equal(decide(bash('cd codigo/front-kronos && gh pr merge 1488 --merge --admin'), config, { view: pr() }), null);
  assert.equal(decide(bash('gh pr merge 1488 --admin --merge -R Org/front-kronos'), config, { view: pr() }), null);
  assert.equal(decide(bash('cd /t/c1/codigo/front-kronos && gh pr merge 7 --merge --admin'), config, { view: pr({ headRefName: 'feat/x' }) }), null);
});

test('merge hook: denies production, drafts, promotion heads and other repos', () => {
  const denied = (d) => d?.hookSpecificOutput?.permissionDecision === 'deny';
  assert.ok(denied(decide(bash('cd codigo/front-kronos && gh pr merge 5 --merge --admin'), config, { view: pr({ baseRefName: 'main' }) })));
  assert.ok(denied(decide(bash('cd codigo/front-kronos && gh pr merge 5 --merge --admin'), config, { view: pr({ isDraft: true }) })));
  assert.ok(denied(decide(bash('cd codigo/front-kronos && gh pr merge 5 --merge --admin'), config, { view: pr({ headRefName: 'release/pendiente-prod' }) })));
  assert.ok(denied(decide(bash('cd codigo/front-kronos && gh pr merge 5 --merge --admin'), config, { view: pr({ state: 'MERGED' }) })));
  assert.ok(denied(decide(bash('gh pr merge 5 --merge --admin -R Org/sapsend'), config, { view: pr() })));
  assert.ok(denied(decide(bash('cd codigo/front-kronos && gh pr merge 5 --merge --admin'), config, { view: () => { throw new Error('network'); } })));
});

test('merge hook: denies other forms, chaining and subagents', () => {
  const denied = (cmd, extra) => decide(bash(cmd, extra), config, { view: pr() })?.hookSpecificOutput?.permissionDecision === 'deny';
  assert.ok(denied('cd codigo/front-kronos && gh pr merge 5 --squash --admin'));
  assert.ok(denied('cd codigo/front-kronos && gh pr merge 5 --merge --admin --delete-branch'));
  assert.ok(denied('cd codigo/front-kronos && gh pr merge 5 --merge --admin && gh workflow run deploy.yml'));
  assert.ok(denied('cd codigo/front-kronos && gh pr merge 5 --merge --admin; echo x'));
  assert.ok(denied('gh pr merge 5 --merge --admin'));
  assert.ok(denied('cd codigo/front-kronos && gh pr merge 5 --merge --admin', { agent_id: 'a1' }));
  assert.equal(decide(bash('git -C codigo/front-kronos status'), config), null);
  assert.equal(parseMergeCommand('gh pr merge $N --merge --admin'), null);
});

test('merge hook: config round-trip', () => {
  assert.deepEqual(decodeConfig(encodeConfig(config)), config);
});

const local = {
  operadoresPases: [], // english-check-ignore: legacy bridge contract (repos-por-proyecto.json and permisosCodigo fields)
  mergeTesting: { authors: ['Nicolas.Rivera@gsslatam.com', 'juan.fonseca@gsslatam.com'], repos: ['front-kronos'] },
  repos: { 'front-kronos': { github: 'Org/front-kronos', clon: '/r/front-kronos', ramaPruebas: 'testing', ramaProduccion: 'main' }, 'api-sap': { github: 'Org/api-sap', clon: '/r/api-sap', ramaPruebas: 'testing', ramaProduccion: 'main' } }, // english-check-ignore: legacy bridge contract (repos-por-proyecto.json and permisosCodigo fields)
};

test('repos file: mergeTesting is validated and passed through the DB policy', () => {
  const v = validarReposPorProyecto({ ...local, proyectos: { 48: { repos: ['front-kronos', 'api-sap'], nivel: 2 } } }); // english-check-ignore: legacy bridge contract (repos-por-proyecto.json and permisosCodigo fields)
  assert.deepEqual(v.mergeTesting, { authors: ['nicolas.rivera@gsslatam.com', 'juan.fonseca@gsslatam.com'], repos: ['front-kronos'] });
  assert.throws(() => validarReposPorProyecto({ ...local, mergeTesting: { authors: [], repos: ['front-kronos'] } }));
  assert.throws(() => validarReposPorProyecto({ ...local, mergeTesting: { authors: ['a@b.co'], repos: ['nope'] } }));
  const policy = { nivel: 3, pases: true, autorizadores: ['nicolas.rivera@gsslatam.com'], repos: [{ slug: 'front-kronos', github: 'Org/front-kronos', ramaPruebas: 'testing', ramaProduccion: 'main' }] }; // english-check-ignore: legacy bridge contract (repos-por-proyecto.json and permisosCodigo fields)
  const json = jsonParaCodigo(policy, local, 48);
  assert.deepEqual(json.mergeTesting.repos, ['front-kronos']);
  assert.equal(json.proyectos['48'].pases, false); // the empty local ceiling still closes production passes
  assert.ok(validarReposPorProyecto(json).mergeTesting);
});

test('permissions: merge into testing opens gh pr merge but keeps workflows closed; the hook is added', () => {
  const repos = [{ nombre: 'front-kronos', github: 'Org/front-kronos', ramaPruebas: 'testing', ramaProduccion: 'main', workflowsProduccion: ['deploy.yml'], worktree: '/t/c1/codigo/front-kronos' }]; // english-check-ignore: legacy bridge contract (repos-por-proyecto.json and permisosCodigo fields)
  const closed = permisosCodigo({ repos, autorizado: false, pases: false, strict: true });
  assert.ok(closed.prohibidas.includes('Bash(gh pr merge *)'));
  const open = permisosCodigo({ repos, autorizado: false, pases: false, strict: true, mergeTesting: repos });
  assert.ok(open.permitidas.includes('Bash(cd codigo/* && gh pr merge *)'));
  assert.ok(!open.prohibidas.includes('Bash(gh pr merge *)'));
  assert.ok(open.prohibidas.includes('Bash(gh workflow run *)'));
  assert.ok(open.prohibidas.includes('Bash(gh pr merge *--squash*)'));
  assert.ok(open.permitidas.includes('Bash(gh pr create *)'));
  assert.ok(!open.prohibidas.some((r) => r.includes('gh pr create * --base')));
  assert.equal(hooksCodigo('/bin/node', { createBases: ['testing'] }).PreToolUse.length, 2);
  assert.ok(open.prohibidas.includes('Bash(*--watch*)'));
  assert.equal(open.puedePasar, false);
  const hooks = hooksCodigo('/bin/node', { mergeTesting: repos });
  assert.equal(hooks.PreToolUse.length, 2);
  assert.match(hooks.PreToolUse[1].hooks[0].command, /hook-merge-testing\.mjs/);
  assert.equal(hooksCodigo('/bin/node').PreToolUse.length, 1);
  const text = textoCodigo({ worktrees: [], autorizado: false, puedePasar: false, autores: ['juan.fonseca@gsslatam.com'], operadores: [], mergeTesting: repos, mergeAuthors: ['juan.fonseca@gsslatam.com'] }); // english-check-ignore: legacy bridge contract (repos-por-proyecto.json and permisosCodigo fields)
  assert.match(text, /SÍ puede fusionar a la rama de PRUEBAS/);
});

test('strict guard: gh pr create needs a testing base, in any flag order', () => {
  const cfg = { repos: [], createBases: ['testing'] };
  const denied = (cmd) => decide(bash(cmd), cfg)?.hookSpecificOutput?.permissionDecision === 'deny';
  assert.ok(!denied('cd codigo/front-kronos && gh pr create --draft --base testing --head proyecto/1-c2 --title "fix: x (y)" --body "a & b; c"'));
  assert.ok(!denied('gh pr create --title t --body-file /t/body.md --base=testing'));
  assert.ok(!denied('cd /abs/codigo/front-kronos && gh pr create -B testing --title t --body b && gh pr view --json url'));
  assert.ok(denied('cd codigo/front-kronos && gh pr create --draft --base main --title t --body b'));
  assert.ok(denied('gh pr create --title t --body b'));
  // A new line starts a new command: the base is checked there too.
  assert.ok(denied('echo ready\ngh pr create --base main --title t --body b'));
  assert.ok(denied('gh pr create --base testing --base main --title t --body b'));
  assert.ok(denied('gh pr create --base testing -R Org/other --title t --body b'));
  assert.ok(denied('gh pr create --base testing --title t --body "$(cat x)"'));
  assert.ok(denied('gh pr create --base testing --title "unbalanced'));
  // Merges stay closed when the turn has no merge rights (the permission rules deny them).
  assert.equal(decide(bash('gh pr merge 5 --merge --admin'), cfg), null);
});
