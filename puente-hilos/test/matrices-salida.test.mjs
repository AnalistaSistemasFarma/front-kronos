import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, existsSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { clearOutgoingMatrices, matricesNote, readOutgoingMatrices } from '../src/hilos.mjs';

function setup() {
  const cwd = mkdtempSync(path.join(tmpdir(), 'matrices-'));
  const matrices = path.join(cwd, 'trabajo', 'matrices');
  mkdirSync(matrices, { recursive: true });
  return { rutas: { matrices }, matrices, cwd };
}

test('reads xlsx/csv from trabajo/matrices, skips others and removes the folder', () => {
  const { rutas, matrices, cwd } = setup();
  writeFileSync(path.join(matrices, 'checklist.xlsx'), 'PK');
  writeFileSync(path.join(matrices, 'datos.csv'), 'a;b\n1;2');
  writeFileSync(path.join(matrices, 'notas.txt'), 'x');
  writeFileSync(path.join(matrices, '.oculto.csv'), 'x');
  writeFileSync(path.join(cwd, 'secreto.csv'), 'x');
  symlinkSync(path.join(cwd, 'secreto.csv'), path.join(matrices, 'enlace.csv'));
  const r = readOutgoingMatrices(rutas);
  assert.deepEqual(r.files.map((f) => f.name), ['checklist.xlsx', 'datos.csv']);
  assert.equal(r.files[1].type, 'text/csv');
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /notas\.txt/);
  assert.equal(existsSync(matrices), false);
});

test('at most 5 matrices per turn', () => {
  const { rutas, matrices } = setup();
  for (let i = 1; i <= 6; i += 1) writeFileSync(path.join(matrices, `m${i}.csv`), 'a\n1');
  const r = readOutgoingMatrices(rutas);
  assert.equal(r.files.length, 5);
  assert.match(r.warnings[0], /máximo 5/);
});

test('no folder means nothing to upload; clear removes leftovers', () => {
  const { rutas, matrices } = setup();
  clearOutgoingMatrices(rutas);
  assert.equal(existsSync(matrices), false);
  assert.deepEqual(readOutgoingMatrices(rutas), { files: [], warnings: [] });
});

test('note tells what was created, updated or failed', () => {
  const note = matricesNote(
    [
      { ok: true, created: true, name: 'checklist validacion' },
      { ok: true, created: false, name: 'datos', versionNo: 3 },
      { ok: false, fileName: 'x.csv', error: 'Solo se suben matrices cuando lo pide un dueño o editor del proyecto.' },
    ],
    ['«notas.txt» no es una matriz (.xlsx o .csv)']
  );
  assert.match(note, /Creé la matriz «checklist validacion»/);
  assert.match(note, /Actualicé la matriz «datos».*versión 3/);
  assert.match(note, /No pude subir la matriz «x\.csv»: Solo se suben/);
  assert.match(note, /Matriz: «notas\.txt»/);
  assert.equal(matricesNote([], []), '');
});
