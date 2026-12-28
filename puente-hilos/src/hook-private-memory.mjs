#!/usr/bin/env node
/**
 * PreToolUse hook of the engram writes in project threads (person-turn.mjs).
 *   node hook-private-memory.mjs <file of hashes>
 * Denies a memory that copies private text of the person who writes, because the other members of the
 * project use the same memory. An unreadable set or input also denies.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { copiesPrivate, readPrivate } from './person-turn.mjs';

const REASON =
  'Memoria no guardada: copia texto privado de la persona (su chat directo u otro proyecto), y esta memoria la usan todos los hilos. Guarde solo lo que se dijo en este proyecto, o espere a que la persona pida guardarlo.';
const deny = () => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: REASON } });

/** Every string inside a value (JSON text included). */
export function stringsIn(value, out = [], depth = 0) {
  if (depth > 8) return out;
  if (typeof value === 'string') {
    let parsed = null;
    if (/^\s*[[{]/.test(value)) {
      try {
        parsed = JSON.parse(value);
      } catch {}
    }
    if (parsed && typeof parsed === 'object') stringsIn(parsed, out, depth + 1);
    else out.push(value);
  } else if (value && typeof value === 'object') for (const v of Object.values(value)) stringsIn(v, out, depth + 1);
  return out;
}

export function decide(input, file) {
  if (input?.hook_event_name !== 'PreToolUse') return deny();
  const set = readPrivate(file);
  return stringsIn(input.tool_input).some((text) => copiesPrivate(text, set)) ? deny() : null;
}

function main() {
  let out;
  try {
    out = decide(JSON.parse(readFileSync(0, 'utf8')), process.argv[2]);
  } catch {
    out = deny();
  }
  if (out) process.stdout.write(JSON.stringify(out));
}

let isEntry = false;
try {
  isEntry = Boolean(process.argv[1]) && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
} catch {}
if (isEntry) main();
