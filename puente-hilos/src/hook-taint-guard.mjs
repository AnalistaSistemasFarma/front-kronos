/**
 * taint-guard hooks for project-thread turns (prompt-injection detection + session taint + egress
 * logging). The runtime is the shared per-Mac kit `~/.taint-guard/bin/taint_guard.py`, the same one
 * the fleet bots use in their settings.json. Bridge turns ignore user settings (`--restricted`,
 * inline `--settings`), so the hooks have to travel inside the inline settings built by claude.mjs.
 *
 * Returns null (no change at all) when the runtime is not installed on this Mac or when
 * HILOS_TAINT_MODE=off. The runtime always exits 0 and is fail-open; in `log` mode it never blocks.
 *
 * Paths are absolute from the bridge's real home (the child may run with another HOME).
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const TAINT_POST_MATCHER =
  '^(WebFetch|WebSearch|Read|Bash)$|^mcp__(playwright|chrome-devtools)__.*$|^mcp__.*__(.*correo.*|.*mail.*|.*message.*|.*sharepoint.*|.*onedrive.*|.*attachment.*|.*adjunto.*|kronos_get_request|kronos_get_ticket|kronos_list_request_notes|.*transcript.*|documento_leer|.*browse.*|.*download.*|.*search.*|.*hilo.*|direct_chat_.*)$';
export const TAINT_PRE_MATCHER =
  '^(Bash|WebFetch)$|^mcp__(playwright__browser_(navigate|run_code_unsafe|evaluate|file_upload|fill_form)|chrome-devtools__(navigate_page|new_page|evaluate_script|upload_file|fill_form))$|^mcp__.*__(.*send.*|.*reply.*|.*delete.*|.*move.*|.*mark_junk|.*upload.*|.*create.*|.*add_note|.*resolve.*|set_request_fields|.*save.*|.*proponer.*|.*agregar.*|.*crear.*|execute_workflow|.*write.*|.*escribir.*|.*categorize.*)$';
export const TAINT_APPROVERS = 'nicolas.rivera@gsslatam.com';
export const TAINT_TIMEOUT = 5;
const PYTHON = '/usr/bin/python3';
const MODES = new Set(['log', 'block', 'off']);

/** Keeps only [A-Za-z0-9_.-]; never empty, never a dot-only name. */
export function safeName(value) {
  const name = String(value ?? '').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 64);
  return /^[._-]*$/.test(name) ? 'unknown' : name;
}

/** Single-quoted shell word. */
export function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/** Normalized mode from HILOS_TAINT_MODE (default log; unknown values fall back to log). */
export function taintMode(raw) {
  const mode = String(raw ?? '').trim().toLowerCase();
  return MODES.has(mode) ? mode : 'log';
}

/**
 * Hook entries ({ PreToolUse, PostToolUse, UserPromptSubmit }, one entry each) or null.
 * `home`, `exists` and `env` are injectable for tests.
 */
export function hookTaintGuard({ home = homedir(), exists = existsSync, env = process.env } = {}) {
  const mode = taintMode(env.HILOS_TAINT_MODE); // english-check-ignore: HILOS_* is the bridge env var contract
  if (mode === 'off' || !home || /[\0\n\r]/.test(home)) return null;
  const shared = join(home, '.taint-guard');
  const script = join(shared, 'bin', 'taint_guard.py');
  if (!exists(script)) return null;
  const agent = safeName(env.HILOS_AGENTE || 'unknown'); // english-check-ignore: existing bridge env var
  const bridgeDir = join(shared, 'bridges', agent);
  const vars = [
    ['TAINT_BOT', `hilos-${agent}`],
    ['TAINT_STATE', join(bridgeDir, 'state')],
    ['TAINT_LOG', join(bridgeDir, 'taint-events.jsonl')],
    ['TAINT_SHARED', shared],
    ['TAINT_MODE', mode],
    ['TAINT_APPROVERS', TAINT_APPROVERS],
  ];
  const prefix = vars.map(([k, v]) => `${k}=${shellQuote(v)}`).join(' ');
  const entry = (matcher, phase) => {
    const hook = { type: 'command', command: `${prefix} ${PYTHON} -I ${shellQuote(script)} ${phase}`, timeout: TAINT_TIMEOUT };
    return matcher ? { matcher, hooks: [hook] } : { hooks: [hook] };
  };
  return {
    PreToolUse: [entry(TAINT_PRE_MATCHER, 'pre')],
    PostToolUse: [entry(TAINT_POST_MATCHER, 'post')],
    UserPromptSubmit: [entry(null, 'prompt')],
  };
}

/** `hooks` plus the taint-guard entries (appended after the existing ones of each event). */
export function mergeTaintHooks(hooks, taint) {
  if (!taint) return hooks;
  const out = { ...(hooks ?? {}) };
  for (const [event, entries] of Object.entries(taint)) out[event] = [...(out[event] ?? []), ...entries];
  return out;
}
