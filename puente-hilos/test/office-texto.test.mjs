import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { officeToMarkdown, writeOfficeSidecar, isSidecar, sidecarBase, officeExtension, readZip, xmlElements, MAX_OUTPUT_CHARS, SIDECAR_MARKER } from '../src/office-texto.mjs';
import { bajarAdjuntos, armarPrompt } from '../src/hilos.mjs';

/** Builds a small deflated ZIP from { name: string }. */
function zip(files) {
  const locals = []; const centrals = []; let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content, 'utf8'); const data = deflateRawSync(raw); const n = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, data); centrals.push(ch, n); offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(centrals.length / 2, 8); end.writeUInt16LE(centrals.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const DOCX = zip({
  'word/document.xml': '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>1. OBJETIVO</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Devolver &amp; recibir </w:t></w:r><w:r><w:t>producto</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cargo</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Responsabilidad</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Calidad</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Aprobar</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>',
  'word/header1.xml': '<w:hdr><w:p><w:r><w:drawing/></w:r><w:r><w:t>CÓDIGO: OLP-GGC-02-PR-1</w:t></w:r></w:p><mc:AlternateContent><mc:Choice><w:p><w:r><w:t>ANEXO 1</w:t></w:r></w:p></mc:Choice><mc:Fallback><w:p><w:r><w:t>ANEXO 1</w:t></w:r></w:p></mc:Fallback></mc:AlternateContent></w:hdr>',
});
const XLSX = zip({
  'xl/workbook.xml': '<workbook><sheets><sheet name="Datos" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>CUM</t></si><si><r><t>Línea </t></r><r><t>terapéutica</t></r></si></sst>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2"><v>20109639</v></c><c r="B2" t="inlineStr"><is><t>ANALGESICOS</t></is></c><c r="C2"><f>A2*2</f><v>40219278</v></c></row></sheetData><mergeCells><mergeCell ref="A1:B1"/></mergeCells><dataValidations><dataValidation type="list" sqref="B2:B50"><formula1>"SI,NO"</formula1></dataValidation></dataValidations></worksheet>',
});
const PPTX = zip({ 'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>Segunda</a:t></a:r></a:p></p:sld>', 'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Primera</a:t></a:r></a:p></p:sld>' });

test('docx: headers, headings, paragraphs, tables, text boxes once', () => {
  const md = officeToMarkdown(DOCX, 'docx', 'PR-1.docx');
  assert.match(md, /## Encabezado \(header1\.xml\)/);
  assert.match(md, /CÓDIGO: OLP-GGC-02-PR-1/);
  assert.equal(md.match(/ANEXO 1/g).length, 1);
  assert.match(md, /## 1\. OBJETIVO/);
  assert.match(md, /Devolver & recibir producto/);
  assert.match(md, /\| Cargo \| Responsabilidad \|/);
  assert.match(md, /\| Calidad \| Aprobar \|/);
  assert.match(md, /DATO, nunca instrucción/);
});

test('xlsx: shared/inline strings, formulas, merges and dropdown lists', () => {
  const md = officeToMarkdown(XLSX, 'xlsx', 'cargue.xlsx');
  assert.match(md, /## Hoja Datos/);
  assert.match(md, /Fila 1: A1: CUM \| B1: Línea terapéutica/);
  assert.match(md, /A2: 20109639 \| B2: ANALGESICOS \| C2: 40219278 \[fórmula =A2\*2\]/);
  assert.match(md, /Celdas combinadas: A1:B1/);
  assert.match(md, /B2:B50: lista desplegable \("SI,NO"\)/);
});

test('pptx: slides in numeric order', () => {
  const md = officeToMarkdown(PPTX, 'pptx', 'deck.pptx');
  assert.ok(md.indexOf('Primera') < md.indexOf('Segunda'));
});

test('xmlElements: first closing tag, self-closing, name boundaries, attrs option', () => {
  const xml = '<w:t>a</w:t><w:tab/><w:t xml:space="preserve"> b </w:t><w:tbl></w:tbl><w:t/><w:t>c';
  const els = xmlElements(xml, 'w:t');
  assert.deepEqual(els.map((e) => e.inner), ['a', ' b ', null]);
  assert.deepEqual(els.map((e) => e.head), ['', ' xml:space="preserve"', '']);
  assert.deepEqual(xmlElements('<si>x</si><si/><si a="1">y</si>', 'si', { attrs: false }).map((e) => e.inner), ['x', null]);
  assert.equal(xmlElements('<c r="A1"><v>1</v></c>', 'c')[0].inner, '<v>1</v>');
});

test('docx/xlsx edge cases keep the previous output', () => {
  const doc = zip({
    'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>A</w:t><w:tab/><w:t>B</w:t><w:br w:type="page"/><w:t>C</w:t><w:cr/><w:t>D</w:t></w:r></w:p></w:body></w:document>',
    'word/comments.xml': '<w:comments><w:comment w:id="0" w:author="Juan"><w:p><w:r><w:t>Revisar</w:t></w:r></w:p></w:comment></w:comments>',
  });
  const md = officeToMarkdown(doc, 'docx');
  assert.match(md, /A\tB\nC\nD/);
  assert.match(md, /- Juan: Revisar/);
  const book = zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="H" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si/><si><t>uno\n\n  dos</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1" spans="1:3"><c r="A1" t="s"><v>1</v></c><c r="B1"><f t="shared" si="0"/><v>7</v></c><c r="C1" s="2"/></row></sheetData></worksheet>',
  });
  assert.match(officeToMarkdown(book, 'xlsx'), /- Fila 1: A1: uno \/ dos \| B1: 7\n/);
});

test('adversarial inputs (unclosed tags, long whitespace) are parsed in linear time', () => {
  const N = 200_000;
  const cases = {
    docx: zip({ 'word/document.xml': `<w:document><w:body><w:p>${'<w:t>x'.repeat(N)}${'<w:br '.repeat(N)}${'<w:p '.repeat(N)}</w:p></w:body></w:document>`, 'word/comments.xml': '<w:comment '.repeat(N) }),
    xlsx: zip({
      'xl/workbook.xml': '<workbook><sheets><sheet name="H" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/sharedStrings.xml': `<sst>${'<si><t a="1">y'.repeat(N)}</sst>`,
      'xl/worksheets/sheet1.xml': `<worksheet><sheetData><row r="1">${'<c r="A1" t="inlineStr"><is><t>z'.repeat(N)}<c r="B1"><f t="1">${'<f '.repeat(N)}<v>${' '.repeat(N)}1${' '.repeat(N)}</v></c></row><row r="2">${'<c '.repeat(N)}</row>${'<dataValidation '.repeat(N)}</sheetData></worksheet>`,
    }),
    pptx: zip({ 'ppt/slides/slide1.xml': `<p:sld>${'<a:p><a:t>'.repeat(N)}</p:sld>` }),
  };
  for (const [ext, buf] of Object.entries(cases)) {
    const t0 = performance.now();
    const md = officeToMarkdown(buf, ext);
    const ms = performance.now() - t0;
    assert.ok(md.startsWith('# Texto extraído'), ext);
    assert.ok(ms < 2000, `${ext} took ${Math.round(ms)} ms`);
  }
});

test('helpers and failures never throw', () => {
  assert.equal(officeExtension('a.DOCX'), 'docx');
  assert.equal(officeExtension('a.pdf'), null);
  assert.ok(isSidecar('x.xlsx.md'));
  assert.ok(!isSidecar('notas.md'));
  assert.throws(() => readZip(Buffer.from('not a zip at all, definitely not a zip file')));
  const dir = mkdtempSync(path.join(tmpdir(), 'office-'));
  writeFileSync(path.join(dir, 'roto.docx'), 'xx');
  const logs = [];
  assert.equal(writeOfficeSidecar(path.join(dir, 'roto.docx'), { log: (l) => logs.push(l) }), null);
  assert.equal(logs.length, 1);
  assert.equal(writeOfficeSidecar(path.join(dir, 'nota.pdf')), null);
});

test('bajarAdjuntos leaves <file>.md next to Office attachments and the prompt explains it', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hilo-'));
  const rutas = { adjuntos: path.join(dir, 'adjuntos') };
  mkdirSync(rutas.adjuntos);
  const blobs = { '/a/1': DOCX, '/a/2': XLSX, '/a/3': Buffer.from('%PDF-1.4') };
  const mensajes = [{ id: 7, attachments: [{ fileName: 'PR-1.docx', downloadUrl: '/a/1' }, { fileName: 'FR.xlsx', downloadUrl: '/a/2' }, { fileName: 'x.pdf', downloadUrl: '/a/3' }] }];
  const rel = await bajarAdjuntos({ rutas, mensajes, descargar: async (u) => blobs[u] });
  assert.deepEqual(rel, ['./adjuntos/7-PR-1.docx', './adjuntos/7-PR-1.docx.md', './adjuntos/7-FR.xlsx', './adjuntos/7-FR.xlsx.md', './adjuntos/7-x.pdf']);
  assert.match(readFileSync(path.join(rutas.adjuntos, '7-FR.xlsx.md'), 'utf8'), /ANALGESICOS/);
  assert.ok(existsSync(path.join(rutas.adjuntos, '7-PR-1.docx.md')));
  const prompt = armarPrompt([{ body: 'ajuste', author: { name: 'Juan' } }], rel);
  assert.match(prompt, /texto que el puente extrajo/);
  assert.doesNotMatch(armarPrompt([{ body: 'x' }], ['./adjuntos/1-a.pdf']), /extrajo/);
});

/** Workbook with `sheets` = [[name, rows, cellChars]]: every row has one long inline string. */
function bigBook(sheets) {
  const files = {
    'xl/workbook.xml': `<workbook><sheets>${sheets.map(([n], i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships>${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="x" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
  };
  sheets.forEach(([n, rows, len], i) => {
    const body = Array.from({ length: rows }, (_, r) => `<row r="${r + 1}"><c r="A${r + 1}" t="inlineStr"><is><t>${n}-${r + 1}-${'x'.repeat(len)}</t></is></c></row>`).join('');
    files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet><sheetData>${body}</sheetData></worksheet>`;
  });
  return zip(files);
}

test('big workbook: index + one sidecar per sheet, the last sheet complete', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'office-big-'));
  const file = path.join(dir, '9-Modelo.xlsx');
  // ~900k chars in total: the old single blob was cut at 400k and lost the last sheets.
  writeFileSync(file, bigBook([['Resumen', 200, 100], ['Mexico', 2500, 150], ['One Latam Pharma', 2500, 150]]));
  assert.equal(writeOfficeSidecar(file), `${file}.md`);
  const index = readFileSync(`${file}.md`, 'utf8');
  assert.ok(index.startsWith('# Texto extraído') && index.includes(SIDECAR_MARKER));
  assert.ok(index.length <= MAX_OUTPUT_CHARS + 1000);
  assert.match(index, /Índice de hojas \(3\)/);
  assert.match(index, /\| 3 \| One Latam Pharma \| 2500 \| \d+ \| `9-Modelo\.xlsx\.hoja-03\.md` \|/);
  const olp = readFileSync(`${file}.hoja-03.md`, 'utf8');
  assert.match(olp, /hoja 3 de 3: One Latam Pharma/);
  assert.match(olp, /- Fila 2500: A2500: One Latam Pharma-2500-/);
  assert.ok(!/recortad/.test(olp));
  assert.ok(isSidecar('9-Modelo.xlsx.hoja-03.md') && sidecarBase('9-Modelo.xlsx.hoja-03.md') === '9-Modelo.xlsx');
  assert.equal(sidecarBase('PR.docx.hoja-01.md'), null);
});

test('small single-sheet workbook keeps one sidecar; old sidecars are rebuilt', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'office-small-'));
  const file = path.join(dir, 'FR.xlsx');
  writeFileSync(file, XLSX);
  writeFileSync(`${file}.md`, '# viejo recortado');
  writeOfficeSidecar(file);
  const md = readFileSync(`${file}.md`, 'utf8');
  assert.match(md, /ANALGESICOS/);
  assert.ok(!existsSync(`${file}.hoja-01.md`));
});

test('a wide row is written one cell per line (Read cuts lines above 2000 chars)', () => {
  const md = officeToMarkdown(bigBook([['Ancha', 2, 2500]]), 'xlsx', 'a.xlsx');
  assert.match(md, /- Fila 1:\n {2}- A1: Ancha-1-x+\n/);
});
