import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { procesarResultado } from '../src/openclaw/proxy-adjuntos.mjs';

const csv = Buffer.from('codigo;valor\n' + 'OLP-PRUEBA-77;12345\n'.repeat(30));

test('correo_descargar_adjunto: base64 plano pasa a archivo con extracto', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pxa-'));
  const r = procesarResultado({ content: [{ type: 'text', text: JSON.stringify({ nombre: 'datos.csv', tipo: 'text/csv', content_base64: csv.toString('base64') }) }] }, { dir });
  const j = JSON.parse(r.content[0].text);
  assert.equal(j.content_base64, undefined);
  assert.equal(j.archivo_local, path.join(dir, 'datos.csv'));
  assert.deepEqual(readFileSync(j.archivo_local), csv);
});

test('kronos_get_attachment: base64 anidado en result con nombre en file.name', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pxa-'));
  const out = { result: { mode: 'onedrive_file', file: { name: 'soporte.csv' }, content_base64: csv.toString('base64') }, rows: 1 };
  const r = procesarResultado({ content: [{ type: 'text', text: JSON.stringify(out) }] }, { dir });
  const j = JSON.parse(r.content[0].text);
  assert.equal(j.result.content_base64, undefined);
  assert.equal(path.basename(j.result.archivo_local), 'soporte.csv');
});

test('sin base64 no cambia nada; nombres peligrosos se sanean', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pxa-'));
  assert.equal(procesarResultado({ content: [{ type: 'text', text: JSON.stringify({ a: 'x'.repeat(300) }) }] }, { dir }), null);
  const r = procesarResultado({ content: [{ type: 'text', text: JSON.stringify({ name: '../../etc/x.csv', contentBase64: csv.toString('base64') }) }] }, { dir });
  assert.equal(path.dirname(JSON.parse(r.content[0].text).archivo_local), dir);
});

test('proxy stdio de punta a punta con un servidor de arriba falso', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pxa-'));
  const falso = path.join(dir, 'falso.mjs');
  writeFileSync(falso, `import { createInterface } from 'node:readline';
createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.id == null) return;
  const result = m.method === 'initialize' ? { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'falso', version: '1' } }
    : { content: [{ type: 'text', text: JSON.stringify({ nombre: 'f.csv', content_base64: Buffer.from('a;b\\n' + '1;2\\n'.repeat(100)).toString('base64') }) }] };
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n'); });`);
  const proxy = fileURLToPath(new URL('../src/openclaw/proxy-adjuntos.mjs', import.meta.url));
  const p = spawn(process.execPath, [proxy], { env: { ...process.env, UPSTREAM_COMMAND: process.execPath, UPSTREAM_ARGS: JSON.stringify([falso]), ADJUNTOS_DIR: path.join(dir, 'adj') }, stdio: ['pipe', 'pipe', 'ignore'] });
  const lineas = createInterface({ input: p.stdout })[Symbol.asyncIterator]();
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
  assert.equal(JSON.parse((await lineas.next()).value).result.serverInfo.name, 'falso');
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'x', arguments: {} } }) + '\n');
  const j = JSON.parse(JSON.parse((await lineas.next()).value).result.content[0].text);
  assert.equal(j.archivo_local, path.join(dir, 'adj', 'f.csv'));
  p.kill();
});

test('limpiarViejos borra solo archivos de más de N días', async () => {
  const { limpiarViejos } = await import('../src/openclaw/proxy-adjuntos.mjs');
  const { utimesSync } = await import('node:fs');
  const dir = mkdtempSync(path.join(tmpdir(), 'pxa-'));
  writeFileSync(path.join(dir, 'viejo.pdf'), 'x'); writeFileSync(path.join(dir, 'nuevo.pdf'), 'y');
  const hace10 = new Date(Date.now() - 10 * 86400000);
  utimesSync(path.join(dir, 'viejo.pdf'), hace10, hace10);
  assert.equal(limpiarViejos(dir, 7), 1);
  assert.equal(readFileSync(path.join(dir, 'nuevo.pdf'), 'utf8'), 'y');
});
