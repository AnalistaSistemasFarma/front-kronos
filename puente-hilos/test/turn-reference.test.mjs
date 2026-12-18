// Turn reference for project threads (2026-12-17): the ids the project administration tools need.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastPersonMessage, PROJECT_ADMIN_RULE, turnReferenceLine } from '../src/turn-reference.mjs';
import { armarPrompt, textoSistema } from '../src/hilos.mjs';

const batch = [
  { id: 10, body: 'hola', author: { name: 'Ana Dueña', email: 'ana@gsslatam.com', kind: 'user' } },
  { id: 11, body: '@orus mire', author: { name: 'Kepler', kind: 'agent' } },
  { id: 12, body: 'ponga el avance en 60', author: { name: 'Ana Dueña', email: 'ana@gsslatam.com', kind: 'user' } },
];

test('the reference points to the last PERSON message of the batch', () => {
  assert.equal(lastPersonMessage(batch).id, 12);
  assert.equal(lastPersonMessage([batch[1]]), null);
  const line = turnReferenceLine(900, batch);
  assert.match(line, /conversation_id=900, message_id=12 \(último mensaje de Ana Dueña\)/);
  assert.match(line, /proyecto_actualizar/);
});

test('no reference without a person message or a valid conversation', () => {
  assert.equal(turnReferenceLine(900, [batch[1]]), '');
  assert.equal(turnReferenceLine(0, batch), '');
  assert.equal(turnReferenceLine(900, []), '');
});

test('the prompt carries the reference as header and the system text the administration rule', () => {
  const prompt = armarPrompt(batch, [], turnReferenceLine(900, batch));
  assert.ok(prompt.startsWith('Referencia de SynerLink de este turno: conversation_id=900, message_id=12'));
  const sys = textoSistema({
    agente: 'Orus',
    contexto: { project: { name: 'Comex', company: { companyName: 'GSS' }, profile: { label: 'Sin conectores' }, instructions: null }, conversation: {} },
    instruccionesEn: 'claude-md', // english-check-ignore: legacy parameter of textoSistema
  });
  assert.ok(sys.includes(PROJECT_ADMIN_RULE));
});
