import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armarArgumentos, armarArgumentosCompleto } from '../src/claude.mjs';
import { hookTaintGuard, mergeTaintHooks, safeName, shellQuote, taintMode, TAINT_POST_MATCHER, TAINT_PRE_MATCHER } from '../src/hook-taint-guard.mjs';

const HOME = '/Users/bridge';
const SCRIPT = `${HOME}/.taint-guard/bin/taint_guard.py`;
const AGENT_VAR = 'HILOS_AGENTE';
const MODE_VAR = 'HILOS_TAINT_MODE';
const present = (p) => p === SCRIPT;
const absent = () => false;
const taintOn = (env = { [AGENT_VAR]: 'orus-pruebas' }) => hookTaintGuard({ home: HOME, exists: present, env });

const SESSION_ID = '11111111-2222-3333-4444-555555555555';
// Adapters to the legacy option names of claude.mjs (pre-rule API, kept as is).
const build = ({ attachments = null, goal = false, code = null, scripts = null, taint }) =>
  armarArgumentos({ perfil: { mcpServers: {}, herramientas: [], web: false }, sesion: { id: SESSION_ID, nueva: true }, rutaMcp: '/m', rutaSistema: '/s', adjuntos: attachments, objetivo: goal, codigo: code, scripts, taint }); // english-check-ignore: legacy armarArgumentos option names
const buildFull = ({ goal = false, taint }) =>
  armarArgumentosCompleto({ completo: { activo: true, rutaMcp: '/h/orus-completo/mcp.json' }, sesion: { id: SESSION_ID, nueva: true }, rutaSistema: '/s', objetivo: goal, taint }); // english-check-ignore: legacy armarArgumentosCompleto option names
const settingsOf = (args) => JSON.parse(args[args.indexOf('--settings') + 1]);
const CODE_HOOK = { matcher: 'Agent', hooks: [{ type: 'command', command: 'node hook-subagentes.mjs' }] };
const CODE = { tools: ['Bash'], permitidas: [], prohibidas: [], hooks: { PreToolUse: [CODE_HOOK] }, sandbox: { enabled: true } };
const SCRIPTS_HOOK = { matcher: 'Bash', hooks: [{ type: 'command', command: 'node hook-scripts-skill.mjs' }] };
const SCRIPTS = { hook: SCRIPTS_HOOK, rules: ['Bash(/usr/bin/python3 /skills/*)'], sandbox: { enabled: true } };
const ATTACHMENTS_HOOK = { matcher: 'mcp__.*', hooks: [{ type: 'command', command: 'node hook-adjuntos-base64.mjs' }] };

const isTaint = (entry) => /taint_guard\.py/.test(entry.hooks[0].command);

test('hookTaintGuard: null without the runtime file or with HILOS_TAINT_MODE=off', () => {
  assert.equal(hookTaintGuard({ home: HOME, exists: absent, env: {} }), null);
  assert.equal(hookTaintGuard({ home: HOME, exists: present, env: { [MODE_VAR]: 'off' } }), null);
  assert.equal(hookTaintGuard({ home: '', exists: () => true, env: {} }), null);
});

test('hookTaintGuard: three entries with absolute quoted paths, log mode by default, timeout 5', () => {
  const t = taintOn();
  assert.deepEqual(Object.keys(t), ['PreToolUse', 'PostToolUse', 'UserPromptSubmit']);
  assert.equal(t.PreToolUse[0].matcher, TAINT_PRE_MATCHER);
  assert.equal(t.PostToolUse[0].matcher, TAINT_POST_MATCHER);
  assert.equal(t.UserPromptSubmit[0].matcher, undefined);
  const post = t.PostToolUse[0].hooks[0];
  assert.equal(post.timeout, 5);
  assert.equal(
    post.command,
    "TAINT_BOT='hilos-orus-pruebas' TAINT_STATE='/Users/bridge/.taint-guard/bridges/orus-pruebas/state' " +
      "TAINT_LOG='/Users/bridge/.taint-guard/bridges/orus-pruebas/taint-events.jsonl' TAINT_SHARED='/Users/bridge/.taint-guard' " +
      "TAINT_MODE='log' TAINT_APPROVERS='nicolas.rivera@gsslatam.com' /usr/bin/python3 -I '/Users/bridge/.taint-guard/bin/taint_guard.py' post",
  );
  assert.match(t.PreToolUse[0].hooks[0].command, / pre$/);
  assert.match(t.UserPromptSubmit[0].hooks[0].command, / prompt$/);
  assert.match(taintOn({ [AGENT_VAR]: 'x', [MODE_VAR]: 'block' }).PreToolUse[0].hooks[0].command, /TAINT_MODE='block'/);
});

test('hookTaintGuard: agent name sanitized; unknown modes fall back to log', () => {
  assert.equal(safeName("a b/../c'; rm -x"), 'a_b_.._c___rm_-x');
  assert.equal(safeName('..'), 'unknown');
  assert.equal(safeName(''), 'unknown');
  assert.equal(shellQuote("it's"), `'it'\\''s'`);
  assert.equal(taintMode('BLOCK '), 'block');
  assert.equal(taintMode('whatever'), 'log');
  assert.equal(taintMode(undefined), 'log');
  const cmd = taintOn({ [AGENT_VAR]: "evil'$(x)" }).PostToolUse[0].hooks[0].command;
  assert.match(cmd, /TAINT_BOT='hilos-evil___x_'/);
  assert.match(taintOn({}).PostToolUse[0].hooks[0].command, /TAINT_BOT='hilos-unknown'/);
});

test('mergeTaintHooks: appends after the existing entries and keeps them', () => {
  const t = taintOn();
  assert.equal(mergeTaintHooks({ a: 1 }, null).a, 1);
  const m = mergeTaintHooks({ PreToolUse: [CODE_HOOK] }, t);
  assert.deepEqual(m.PreToolUse[0], CODE_HOOK);
  assert.ok(isTaint(m.PreToolUse[1]));
  assert.ok(isTaint(m.PostToolUse[0]) && isTaint(m.UserPromptSubmit[0]));
});

test('armarArgumentos: without the runtime every variant stays exactly as before', () => {
  const noTaint = hookTaintGuard({ home: HOME, exists: absent, env: {} });
  assert.equal(settingsOf(build({ attachments: null, taint: noTaint })).disableAllHooks, true);
  assert.equal(settingsOf(build({ attachments: null, taint: noTaint })).hooks, undefined);
  assert.deepEqual(Object.keys(settingsOf(build({ attachments: ATTACHMENTS_HOOK, taint: noTaint })).hooks), ['PostToolUse']);
  assert.deepEqual(settingsOf(build({ goal: true, attachments: null, taint: noTaint })).hooks, {});
  const code = settingsOf(build({ code: CODE, attachments: null, taint: noTaint }));
  assert.deepEqual(code.hooks, { PreToolUse: [CODE_HOOK] });
  const scripts = settingsOf(build({ scripts: SCRIPTS, attachments: null, taint: noTaint }));
  assert.deepEqual(scripts.hooks, { PreToolUse: [SCRIPTS_HOOK] });
});

test('armarArgumentos: with the runtime the taint hooks go into EVERY variant, after the existing ones', () => {
  const t = taintOn();
  // Base (no attachments hook, no goal): hooks enabled only for taint-guard.
  const base = settingsOf(build({ attachments: null, taint: t }));
  assert.equal(base.disableAllHooks, false);
  assert.deepEqual(Object.keys(base.hooks).sort(), ['PostToolUse', 'PreToolUse', 'UserPromptSubmit']);
  assert.equal(base.permissions.disableBypassPermissionsMode, 'disable');
  assert.equal(base.enabledPlugins['telegram@claude-plugins-official'], false);
  // Attachments: its PostToolUse stays first.
  const adj = settingsOf(build({ attachments: ATTACHMENTS_HOOK, taint: t }));
  assert.deepEqual(adj.hooks.PostToolUse[0], ATTACHMENTS_HOOK);
  assert.ok(isTaint(adj.hooks.PostToolUse[1]));
  // Goal.
  const goal = settingsOf(build({ goal: true, attachments: null, taint: t }));
  assert.equal(goal.disableAllHooks, false);
  assert.ok(isTaint(goal.hooks.PreToolUse[0]));
  // Code: subagent hook first, then scripts, then taint; sandbox kept.
  const code = settingsOf(build({ code: CODE, scripts: SCRIPTS, attachments: ATTACHMENTS_HOOK, taint: t }));
  assert.deepEqual(code.hooks.PreToolUse.slice(0, 2), [CODE_HOOK, SCRIPTS_HOOK]);
  assert.ok(isTaint(code.hooks.PreToolUse[2]));
  assert.deepEqual(code.hooks.PostToolUse[0], ATTACHMENTS_HOOK);
  assert.equal(code.sandbox.enabled, true);
  // Scripts only.
  const scripts = settingsOf(build({ scripts: SCRIPTS, attachments: null, taint: t }));
  assert.deepEqual(scripts.hooks.PreToolUse[0], SCRIPTS_HOOK);
  assert.ok(isTaint(scripts.hooks.PreToolUse[1]));
  // Existing guards still throw.
  assert.throws(() => build({ code: { ...CODE, hooks: {} }, taint: t }), /hook de subagentes/);
  assert.throws(() => build({ code: { ...CODE, sandbox: null }, taint: t }), /sin sandbox/);
  assert.throws(() => build({ scripts: { ...SCRIPTS, hook: null }, taint: t }), /hook or rules/);
});

test('armarArgumentosCompleto: taint hooks with and without goal; unchanged without the runtime', () => {
  const t = taintOn();
  const plain = settingsOf(buildFull({ taint: t }));
  assert.equal(plain.disableAllHooks, false);
  assert.ok(isTaint(plain.hooks.PostToolUse[0]) && isTaint(plain.hooks.PreToolUse[0]) && isTaint(plain.hooks.UserPromptSubmit[0]));
  const goal = settingsOf(buildFull({ goal: true, taint: t }));
  assert.equal(goal.disableAllHooks, false);
  assert.ok(isTaint(goal.hooks.PreToolUse[0]));
  const off = settingsOf(buildFull({ taint: null }));
  assert.equal(off.disableAllHooks, true);
  assert.equal(off.hooks, undefined);
});
