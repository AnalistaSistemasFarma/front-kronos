#!/usr/bin/env node
/**
 * synerlink-preview: shows a worktree running, with hot reload, on an HTTPS link for a phone.
 * Only reads and writes <worktree>/.next-preview, so it also works inside a sandboxed project thread.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const HELP = `Uso: synerlink-preview <start|shot|status|stop> [ruta] [opciones]
  start [ruta]   sirve esta copia y entrega el enlace (ruta de la pantalla: /process/chat)
  shot [ruta]    captura de la pantalla con el usuario de prueba
  status         estado y enlace
  stop           cierra el enlace
Opciones: --dir <copia de trabajo>  --minutes <5-480>  --take (reemplaza la vista previa de otra copia)
          --width <390>  --dark  --wait <ms>`;

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? undefined : args.splice(at, 2)[1];
};
const flag = (name) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && Boolean(args.splice(at, 1));
};
const dir = path.resolve(option('dir') ?? process.cwd());
const request = { id: randomUUID(), minutes: option('minutes'), width: option('width'), wait: option('wait'), take: flag('take'), dark: flag('dark') };
const [action, route] = args;
request.action = action;
request.route = route;

if (!['start', 'shot', 'status', 'stop'].includes(action)) {
  console.log(HELP);
  process.exit(action ? 1 : 0);
}
if (!fs.existsSync(path.join(dir, 'next.config.ts'))) {
  console.error(`No es una copia de front-kronos: ${dir}. Use --dir.`);
  process.exit(1);
}
const work = path.join(dir, '.next-preview');
const read = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(work, 'status.json'), 'utf8'));
  } catch {
    return { state: 'stopped' };
  }
};
const show = (s) => {
  if (s.state === 'busy') console.log(`Ocupada por ${s.by} hasta ${s.until}. Pida permiso y use --take para reemplazarla.`);
  if (s.link && s.state === 'ready') console.log(`Enlace: ${s.link}\nVence: ${s.expiresAt}${s.secondsToReady ? `\nLista en ${s.secondsToReady} s` : ''}`);
  if (s.screenshot) console.log(`Captura: ${s.screenshot}`);
  if (s.problem) console.log(`Problema: ${s.problem}`);
  if (s.state === 'stopped') console.log(`Apagada${s.reason ? ` (${s.reason})` : ''}.`);
};

if (action === 'status') {
  show(read());
  process.exit(0);
}
fs.mkdirSync(work, { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(work, 'request.tmp'), JSON.stringify(request));
fs.renameSync(path.join(work, 'request.tmp'), path.join(work, 'request.json'));

const began = Date.now();
let step = '';
for (;;) {
  await new Promise((r) => setTimeout(r, 300));
  const s = read();
  if (s.id === request.id) {
    if (s.step && s.step !== step) console.log(`${(step = s.step)}...`);
    if (s.state !== 'starting') {
      show(s);
      process.exit(s.state === 'ready' || s.state === 'stopped' ? 0 : 1);
    }
  }
  if (Date.now() - began > 15_000 && fs.existsSync(path.join(work, 'request.json'))) {
    console.error('El servicio de vista previa no responde o está atendiendo otra copia. Revise com.horus.synerlink-preview.');
    process.exit(1);
  }
  if (Date.now() - began > 300_000) {
    console.error('La vista previa no quedó lista en 5 minutos.');
    process.exit(1);
  }
}
