// Descriptive project branches and PR convention (Nicolás Rivera, msg 49271).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  PUBLIC_URL_BY_ENVIRONMENT,
  isConversationBranch,
  prepararWorktrees,
  ramaDeConversacion,
  findExistingConversationBranch,
  projectSlug,
  textoCodigo,
  prConventionText,
  synerlinkThreadUrl,
} from '../src/codigo.mjs';
import { textoCodigoOpenclaw } from '../src/openclaw/codigo.mjs';

test('project slug: lowercase ASCII, no accents, dashes, max 40 chars', () => {
  assert.equal(projectSlug('Gestión de Calidad — SynerLink'), 'gestion-de-calidad-synerlink');
  assert.equal(projectSlug('  Módulo  Ñandú / Compras (Fase 2)!! '), 'modulo-nandu-compras-fase-2');
  assert.equal(projectSlug(''), '');
  assert.equal(projectSlug(null), '');
  assert.equal(projectSlug('¿¡ !?'), '');
  const long = projectSlug('Plan de sprints de requerimientos del sistema de gestión documental OLP');
  assert.ok(long.length <= 40, long);
  assert.ok(long.split('-').every((part) => /^[a-z0-9]+$/.test(part)), long);
  assert.equal(long, 'plan-de-sprints-de-requerimientos-del');
  assert.equal(projectSlug('a'.repeat(60)).length, 40);
});

test('new branch name carries the project slug; without a name it keeps the old format', () => {
  assert.equal(ramaDeConversacion(62, 261, 'Gestión de calidad SynerLink'), 'proyecto/62-gestion-de-calidad-synerlink-c261');
  assert.equal(ramaDeConversacion(62, 261), 'proyecto/62-c261');
  assert.equal(ramaDeConversacion(62, 261, '***'), 'proyecto/62-c261');
});

test('a conversation branch is recognised in both formats and never mixed with another conversation', () => {
  assert.ok(isConversationBranch('proyecto/62-c261', 62, 261));
  assert.ok(isConversationBranch('proyecto/62-gestion-de-calidad-c261', 62, 261));
  assert.ok(!isConversationBranch('proyecto/62-c2610', 62, 261));
  assert.ok(!isConversationBranch('proyecto/62-c1261', 62, 261));
  assert.ok(!isConversationBranch('proyecto/620-c261', 62, 261));
  assert.ok(!isConversationBranch('proyecto/62-c261-fix', 62, 261));
  assert.ok(!isConversationBranch('proyecto/62-hotfix-x', 62, 261));
  assert.ok(!isConversationBranch(undefined, 62, 261));
});

test('existing branch lookup prefers the old exact name', () => {
  const run = (out) => () => out;
  assert.equal(findExistingConversationBranch({ clon: '/x', idProject: 62, idConversation: 261, ejecutarGit: run('proyecto/62-abc-c261\nproyecto/62-c261\nproyecto/62-c2610\n') }), 'proyecto/62-c261'); // english-check-ignore: legacy bridge API field
  assert.equal(findExistingConversationBranch({ clon: '/x', idProject: 62, idConversation: 261, ejecutarGit: run('proyecto/62-abc-c261\nproyecto/62-hotfix\n') }), 'proyecto/62-abc-c261'); // english-check-ignore: legacy bridge API field
  assert.equal(findExistingConversationBranch({ clon: '/x', idProject: 62, idConversation: 261, ejecutarGit: run('') }), null); // english-check-ignore: legacy bridge API field
  assert.equal(
    findExistingConversationBranch({ clon: '/x', idProject: 62, idConversation: 261, ejecutarGit: () => { throw new Error('boom'); } }), // english-check-ignore: legacy bridge API field
    null
  );
});

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
}

function makeClone() {
  const root = mkdtempSync(path.join(tmpdir(), 'project-branches-'));
  const origin = path.join(root, 'origin.git');
  const clone = path.join(root, 'clone');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'testing', origin]);
  execFileSync('git', ['clone', '-q', origin, clone]);
  git(clone, 'config', 'user.email', 't@x.com');
  git(clone, 'config', 'user.name', 't');
  git(clone, 'checkout', '-q', '-b', 'testing');
  writeFileSync(path.join(clone, 'a.txt'), 'a');
  git(clone, 'add', '.');
  git(clone, 'commit', '-q', '-m', 'init');
  git(clone, 'push', '-q', 'origin', 'testing');
  return { root, clone };
}

const repoOf = (clone) => ({ nombre: 'demo', github: 'o/demo', clon: clone, ramaPruebas: 'testing', ramaProduccion: 'main', workflowsProduccion: [], stubsPruebas: {} }); // english-check-ignore: legacy bridge API field

test('prepararWorktrees: new conversation gets the slug branch', () => {
  const { root, clone } = makeClone();
  try {
    const routes = { cwd: path.join(root, 'thread-a') };
    const [w] = prepararWorktrees({ repos: [repoOf(clone)], rutas: routes, idProject: 62, idConversation: 261, projectName: 'Gestión de calidad', envGit: process.env }); // english-check-ignore: legacy bridge API field
    assert.equal(w.rama, 'proyecto/62-gestion-de-calidad-c261');
    assert.equal(git(w.worktree, 'rev-parse', '--abbrev-ref', 'HEAD'), 'proyecto/62-gestion-de-calidad-c261');
    // Second turn (worktree already mounted): same branch.
    const [again] = prepararWorktrees({ repos: [repoOf(clone)], rutas: routes, idProject: 62, idConversation: 261, projectName: 'Gestión de calidad', envGit: process.env }); // english-check-ignore: legacy bridge API field
    assert.equal(again.rama, 'proyecto/62-gestion-de-calidad-c261');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('prepararWorktrees: an old mounted worktree keeps its old branch (no rename)', () => {
  const { root, clone } = makeClone();
  try {
    const routes = { cwd: path.join(root, 'thread-b') };
    const target = path.join(routes.cwd, 'codigo', 'demo');
    git(clone, 'worktree', 'add', '-q', '--no-track', '-b', 'proyecto/62-c261', target, 'origin/testing');
    const [w] = prepararWorktrees({ repos: [repoOf(clone)], rutas: routes, idProject: 62, idConversation: 261, projectName: 'Gestión de calidad', envGit: process.env }); // english-check-ignore: legacy bridge API field
    assert.equal(w.rama, 'proyecto/62-c261');
    assert.equal(git(clone, 'branch', '--list', 'proyecto/62-gestion*'), '');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('prepararWorktrees: an old branch without a mounted folder is reused, not renamed', () => {
  const { root, clone } = makeClone();
  try {
    git(clone, 'branch', '-q', 'proyecto/62-c261', 'origin/testing');
    const routes = { cwd: path.join(root, 'thread-c') };
    const [w] = prepararWorktrees({ repos: [repoOf(clone)], rutas: routes, idProject: 62, idConversation: 261, projectName: 'Gestión de calidad', envGit: process.env }); // english-check-ignore: legacy bridge API field
    assert.equal(w.rama, 'proyecto/62-c261');
    assert.ok(existsSync(path.join(w.worktree, 'a.txt')));
    assert.equal(git(clone, 'branch', '--list', 'proyecto/62-gestion*'), '');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('thread link uses the same path as the SynerLink notifications', () => {
  assert.equal(synerlinkThreadUrl('https://groupsharedservices.farmalogica.com:8445/', 62, 261), 'https://groupsharedservices.farmalogica.com:8445/process/proyectos/62?conversacion=261');
  assert.equal(synerlinkThreadUrl(null, 62, 261), null);
  assert.equal(PUBLIC_URL_BY_ENVIRONMENT.produccion, 'https://groupsharedservices.farmalogica.com:8445');
});

test('PR convention: English [Project <id>] title prefix and a body block with name, ids and link', () => {
  const url = synerlinkThreadUrl(PUBLIC_URL_BY_ENVIRONMENT.produccion, 62, 261);
  const t = prConventionText({ idProject: 62, projectName: 'Gestión de calidad', idConversation: 261, threadUrl: url });
  assert.match(t, /\[Project 62\] /);
  assert.match(t, /SynerLink project: Gestión de calidad \(id 62\)/);
  assert.match(t, /Conversation: 261/);
  assert.match(t, /Thread: https:\/\/groupsharedservices\.farmalogica\.com:8445\/process\/proyectos\/62\?conversacion=261/);
  assert.match(t, /proyecto\/62-gestion-de-calidad-…/);
  assert.equal(prConventionText({ idProject: 0, projectName: 'x', idConversation: 1 }), '');
  // Both runners put it in the turn header.
  const repo = { nombre: 'demo', github: 'o/demo', ramaPruebas: 'testing', ramaProduccion: 'main', workflowsProduccion: [], worktree: '/w', rama: 'proyecto/62-gestion-de-calidad-c261' }; // english-check-ignore: legacy bridge API field
  assert.ok(textoCodigo({ worktrees: [repo], autorizado: false, puedePasar: false, autores: [], operadores: ['a@x.com'], prConvention: t }).includes(t)); // english-check-ignore: legacy bridge API field
  assert.ok(textoCodigoOpenclaw({ worktrees: [repo], guardia: { git: 'g', gh: 'h' }, tokenListo: true, prConvention: t }).includes(t));
});
