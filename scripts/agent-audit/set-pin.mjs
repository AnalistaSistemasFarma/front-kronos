#!/usr/bin/env node
/**
 * Sets (or removes) the PIN of the agent audit module.
 *
 * Only a scrypt hash of the PIN is written, to `agent-audit-pin.hash` next to the real
 * `.env` of the app (the blue/green colors share it through the .env symlink). The app
 * reads it at runtime: no restart is needed. The PIN is read from stdin, never from the
 * command line (it would stay in the shell history), and is never printed.
 *
 * Usage, from the app folder (the one that has the .env):
 *   node scripts/agent-audit/set-pin.mjs            # asks for the PIN twice (hidden)
 *   node scripts/agent-audit/set-pin.mjs --remove   # deletes the hash: module locked for all
 *   node scripts/agent-audit/set-pin.mjs --file <path>   # explicit hash file
 *   printf '%s\n%s\n' "$PIN" "$PIN" | node scripts/agent-audit/set-pin.mjs   # piped stdin
 *
 * Without a valid hash file the module stays locked for everyone (fail closed).
 */
import { randomBytes, scryptSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

export const PIN_HASH_FILE_NAME = 'agent-audit-pin.hash';
export const MIN_PIN_LENGTH = 6;
export const MAX_PIN_LENGTH = 128;
const N = 32768;
const R = 8;
const P = 1;

/** Same format lib/agent-audit/pin-hash.ts verifies. */
export function hashPin(pin, salt = randomBytes(16)) {
  const key = scryptSync(pin.normalize('NFC'), salt, 32, { N, r: R, p: P, maxmem: 256 * N * R + 16 * 1024 * 1024 });
  return `scrypt:v1:${N}:${R}:${P}:${salt.toString('base64url')}:${key.toString('base64url')}`;
}

/** Null when acceptable, otherwise the reason (in Spanish: it is shown to the person). */
export function pinProblem(pin) {
  if (typeof pin !== 'string' || pin.length < MIN_PIN_LENGTH) return `El PIN debe tener al menos ${MIN_PIN_LENGTH} caracteres.`;
  if (pin.length > MAX_PIN_LENGTH) return `El PIN no puede pasar de ${MAX_PIN_LENGTH} caracteres.`;
  if (/^(.)\1+$/.test(pin)) return 'El PIN no puede repetir un solo carácter.';
  if ('01234567890'.includes(pin) || '09876543210'.includes(pin)) return 'El PIN no puede ser una secuencia.';
  return null;
}

export function defaultHashFile(cwd = process.cwd()) {
  try {
    return path.join(path.dirname(fs.realpathSync(path.join(cwd, '.env'))), PIN_HASH_FILE_NAME);
  } catch {
    return null;
  }
}

function writeAtomically(file, content) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

async function readLinesHidden(prompts) {
  const answers = [];
  if (!process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, terminal: false });
    for await (const line of rl) {
      answers.push(line.replace(/\r$/, ''));
      if (answers.length === prompts.length) break;
    }
    rl.close();
    return answers;
  }
  for (const prompt of prompts) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let muted = false;
    const output = rl.output;
    rl._writeToOutput = (s) => {
      if (!muted) output.write(s);
    };
    const answer = await new Promise((resolve) => {
      rl.question(prompt, (a) => resolve(a));
      muted = true;
    });
    output.write('\n');
    rl.close();
    answers.push(answer);
  }
  return answers;
}

async function main() {
  const args = process.argv.slice(2);
  const fileIdx = args.indexOf('--file');
  const file = fileIdx >= 0 ? path.resolve(args[fileIdx + 1] ?? '') : defaultHashFile();
  if (!file) {
    console.error('No se encontró el .env en esta carpeta. Ejecute el script desde la carpeta de la aplicación o use --file.');
    process.exit(2);
  }

  if (args.includes('--remove')) {
    fs.rmSync(file, { force: true });
    console.log(`PIN eliminado (${file}). El módulo queda bloqueado para todos.`);
    return;
  }

  const [pin, confirm] = await readLinesHidden(['PIN nuevo: ', 'Repita el PIN: ']);
  if (pin !== confirm) {
    console.error('Los PIN no coinciden. No se cambió nada.');
    process.exit(1);
  }
  const problem = pinProblem(pin);
  if (problem) {
    console.error(`${problem} No se cambió nada.`);
    process.exit(1);
  }
  writeAtomically(file, `${hashPin(pin)}\n`);
  console.log(`PIN configurado (solo el hash, en ${file}). Rige en menos de 5 segundos, sin reiniciar.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error('No se pudo configurar el PIN:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
