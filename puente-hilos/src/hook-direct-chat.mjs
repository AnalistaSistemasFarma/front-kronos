#!/usr/bin/env node
/**
 * Hook of the turns with direct chat (direct-chat.mjs). `node hook-direct-chat.mjs <file of hashes>`
 *   - PostToolUse of direct_chat_*: adds the text that the tool returned to the private set.
 *   - PreToolUse of the engram writes: denies a memory that copies private text, because the other
 *     members of the project use the same memory. An unreadable set or input also denies.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { addPrivate, copiesPrivate, readPrivate } from './direct-chat.mjs';

const REASON =
  'Memoria no guardada: copia texto del chat directo de una persona, que es privado, y esta memoria la usan todos los hilos. Guarde solo lo que se dijo en el proyecto. Si la persona quiere que usted recuerde lo de su chat, que se lo pida allá.';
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

/** Texts of the messages that direct_chat_* returned (never the fixed note of the tool). */
export function messageTexts(response) {
  const found = [];
  const walk = (value, depth) => {
    if (depth > 8 || !value) return;
    if (typeof value === 'string') {
      try {
        walk(JSON.parse(value), depth + 1);
      } catch {}
    } else if (Array.isArray(value)) for (const v of value) walk(v, depth + 1);
    else if (typeof value === 'object') {
      if (Array.isArray(value.messages)) for (const m of value.messages) if (typeof m?.text === 'string') found.push(m.text);
      for (const [k, v] of Object.entries(value)) if (k !== 'messages') walk(v, depth + 1);
    }
  };
  walk(response, 0);
  // Unknown shape: everything counts as private.
  return found.length > 0 ? found : stringsIn(response);
}

export function decide(input, file) {
  if (input?.hook_event_name === 'PostToolUse') {
    addPrivate(file, messageTexts(input.tool_response));
    return null;
  }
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
