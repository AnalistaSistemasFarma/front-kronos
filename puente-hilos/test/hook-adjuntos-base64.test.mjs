import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { procesar, nombreSeguro, rutaGuardada } from '../src/hook-adjuntos-base64.mjs';

const pdf = Buffer.from('%PDF-1.4\n' + 'x'.repeat(400));
const respuesta = (extra = {}) => JSON.stringify({ nombre: 'Informe nov.pdf', tipo: 'application/pdf', content_base64: pdf.toString('base64'), ...extra });

test('decodifica el adjunto a ./trabajo/adjuntos-correo y quita el base64 de la salida', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'adj-'));
  const out = procesar({ tool_name: 'mcp__sharepoint-olp__correo_descargar_adjunto', cwd, tool_response: [{ type: 'text', text: respuesta() }] });
  const j = JSON.parse(out[0].text);
  assert.equal(j.content_base64, undefined);
  assert.equal(j.archivo_local, path.join(cwd, 'trabajo/adjuntos-correo/Informe nov.pdf'));
  assert.deepEqual(readFileSync(j.archivo_local), pdf);
  // Nunca sobrescribe.
  const otro = JSON.parse(procesar({ tool_name: 'mcp__x__y', cwd, tool_response: [{ type: 'text', text: respuesta() }] })[0].text);
  assert.equal(path.basename(otro.archivo_local), 'Informe nov (2).pdf');
});

test('sin base64, sin MCP o JSON ajeno: no opina', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'adj-'));
  assert.equal(procesar({ tool_name: 'Read', cwd, tool_response: respuesta() }), null);
  assert.equal(procesar({ tool_name: 'mcp__a__b', cwd, tool_response: [{ type: 'text', text: JSON.stringify({ a: 'b'.repeat(300) }) }] }), null);
  assert.equal(existsSync(path.join(cwd, 'trabajo')), false);
});

test('nombres saneados: sin carpetas ni puntos iniciales', () => {
  assert.equal(nombreSeguro('../../etc/passwd'), 'passwd');
  assert.equal(nombreSeguro('.env'), 'env');
  assert.equal(nombreSeguro('', 'application/pdf'), 'adjunto.pdf');
});

test('salida grande guardada por Claude Code: solo lee tool-results de la propia sesión', () => {
  const raiz = mkdtempSync(path.join(tmpdir(), 'adj-'));
  const transcript = path.join(raiz, 'projects/p/abc.jsonl');
  mkdirSync(path.join(raiz, 'projects/p/abc/tool-results'), { recursive: true });
  const guardado = path.join(raiz, 'projects/p/abc/tool-results/mcp-x-correo_descargar_adjunto-1.txt');
  writeFileSync(guardado, respuesta());
  const aviso = (r) => `Error: result (113,075 characters across 8 lines) exceeds maximum allowed tokens. Output has been saved to ${r}.\nFormat: Plain text`;
  assert.equal(rutaGuardada(aviso(guardado), transcript), guardado);
  assert.equal(rutaGuardada(aviso('/etc/hosts.txt'), transcript), null);
  const cwd = path.join(raiz, 'conv');
  mkdirSync(cwd);
  const j = JSON.parse(procesar({ tool_name: 'mcp__x__correo_descargar_adjunto', cwd, transcript_path: transcript, tool_response: aviso(guardado) })[0].text);
  assert.deepEqual(readFileSync(j.archivo_local), pdf);
});

test('kronos_get_attachment: base64 dentro de result, nombre en result.file.name', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'adj-'));
  const texto = JSON.stringify({ result: { mode: 'onedrive_file', file: { name: 'soporte.pdf', mime_type: 'application/pdf' }, content_base64: pdf.toString('base64') }, rows: 1 });
  const j = JSON.parse(procesar({ tool_name: 'mcp__kronos-synerlink__kronos_get_attachment', cwd, tool_response: [{ type: 'text', text: texto }] })[0].text);
  assert.equal(j.rows, 1);
  assert.equal(j.result.content_base64, undefined);
  assert.equal(j.result.archivo_local, path.join(cwd, 'trabajo/adjuntos-correo/soporte.pdf'));
});
