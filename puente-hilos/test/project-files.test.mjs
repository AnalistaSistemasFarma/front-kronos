import test from 'node:test';
import assert from 'node:assert/strict';
import { filesProposalRule, projectFilesText, proposalsNote } from '../src/project-files.mjs';

test('archivos.md: id, name and folder; a name cannot break the table and matrices are left out', () => {
  const t = projectFilesText({
    project: {
      name: 'SST',
      files: [
        { id: 12, fileName: 'a|b\nc.pdf', folderPath: null },
        { id: 13, fileName: 'model.pdf', folderPath: 'Tech/Old' },
        { id: 'matrix-4', fileName: 'MATRIX.md' },
      ],
    },
  });
  assert.match(t, /\| 12 \| a\\\|b c\.pdf \| \(raíz\) \|/);
  assert.match(t, /\| 13 \| model\.pdf \| Tech\/Old \|/);
  assert.doesNotMatch(t, /MATRIX/);
  assert.match(projectFilesText({ project: { name: 'x' } }), /no tiene archivos/);
});

test('the rule names the paths, the format and that a person confirms', () => {
  const t = filesProposalRule({ listPath: '/ctx/archivos.md', proposalsPath: '/w/p.json' });
  assert.match(t, /\/w\/p\.json/);
  assert.match(t, /\/ctx\/archivos\.md/);
  assert.match(t, /"kind":"files_organize"/);
  assert.match(t, /Nada cambia hasta que un dueño o editor lo confirme en la pestaña Archivos/);
});

const apiResult = (created, rejected = []) => JSON.parse(`{"creadas":${JSON.stringify(created)},"rechazadas":${JSON.stringify(rejected)}}`);

test('the note says where each proposal waits', () => {
  const task = { kind: 'tarea_crear' };
  const files = { kind: 'files_organize' };
  assert.equal(proposalsNote([task], apiResult([1])), '\n\n📌 Dejé 1 propuesta en el **Cronograma** del proyecto. Nada cambia hasta que un dueño o editor la confirme.');
  const only = proposalsNote([files], apiResult([1]));
  assert.match(only, /pestaña \*\*Archivos\*\*/);
  assert.doesNotMatch(only, /Cronograma/);
  const mixed = proposalsNote([task, files, files, task], apiResult([1, 2, 3], [{ indice: 1, error: 'repeated name' }]));
  assert.match(mixed, /2 propuestas en el \*\*Cronograma\*\*[\s\S]*1 propuesta en la pestaña \*\*Archivos\*\*[\s\S]*1 propuesta no se pudo registrar: repeated name/);
  assert.equal(proposalsNote([], null), '');
});
