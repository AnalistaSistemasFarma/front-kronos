import { describe, expect, it } from 'vitest';
import { actHtml, createAct, parseActInput, totalParts } from '../acts';
import { parsePartsText } from '../../../components/sgc/biomedica/BiomedActsModal';

type Row = Record<string, unknown>;
const access = { idCompany: 3, companyName: 'ONE LATAM PHARMA', canUse: true, canConfigure: false };
const equipment = [
  { id_biomed_equipo: 1, codigo_interno: '4053677', equipo: 'BOMBA', marca: 'MINDRAY', modelo: 'VP5', serie: 'SK1', cliente: 'SANSMED', sede: 'Urgencias', ciudad: 'Bogotá', software_version: '1.2' },
  { id_biomed_equipo: 2, codigo_interno: '4053677', equipo: 'BOMBA', marca: 'MINDRAY', modelo: 'VP5', serie: 'SK2', cliente: 'SANSMED', sede: 'Urgencias', ciudad: 'Bogotá', software_version: null },
];

function fakeDb() {
  const events: Row[] = [];
  const db = {
    events,
    biomedEquipo: { findMany: async ({ where }: { where: { id_biomed_equipo: { in: number[] } } }) => equipment.filter((e) => where.id_biomed_equipo.in.includes(e.id_biomed_equipo)) }, // english-check-ignore: legacy Prisma model
    sgcDocument: { findFirst: async () => ({ title: 'ACTA DE ENTREGA O INVENTARIO', current_version_id: 9 }) },
    sgcDocumentVersion: { findUnique: async () => ({ version_number: 1 }) },
    biomedEquipoEvento: { createMany: async ({ data }: { data: Row[] }) => events.push(...data) }, // english-check-ignore: legacy Prisma model
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
  };
  return db;
}

describe('Biomedical acts and technical visit (2026-12-15)', () => {
  it('validates the request', () => {
    expect(() => parseActInput({ kind: 'x', equipmentIds: [1] })).toThrow('tipo de documento');
    expect(() => parseActInput({ kind: 'staff_delivery', equipmentIds: [], recipientName: 'Ana' })).toThrow('al menos un equipo');
    expect(() => parseActInput({ kind: 'staff_delivery', equipmentIds: [1] })).toThrow('especialista');
    expect(() => parseActInput({ kind: 'customer_delivery', equipmentIds: [1], recipientName: 'Ana' })).toThrow('motivo');
    const v = parseActInput({ kind: 'technical_visit', equipmentIds: [1, 2], recipientName: 'Jefe', findings: { 1: { finding: 'Pantalla rota', parts: [{ name: 'Pantalla', quantity: 1 }, { name: '', quantity: 2 }] }, 99: { finding: 'x' } } });
    expect(v.findings).toEqual({ 1: { finding: 'Pantalla rota', parts: [{ name: 'Pantalla', quantity: 1 }] } });
  });

  it('adds the spare parts of a visit and parses the «name x quantity» lines', () => {
    expect(totalParts({ 1: { finding: null, parts: [{ name: 'Batería', quantity: 1 }] }, 2: { finding: null, parts: [{ name: 'batería', quantity: 2 }, { name: 'Clamp', quantity: 1 }] } })).toEqual([
      { name: 'Batería', quantity: 3 },
      { name: 'Clamp', quantity: 1 },
    ]);
    expect(parsePartsText('Batería x 2\nClamp\n Cable de poder × 1 \n')).toEqual([
      { name: 'Batería', quantity: 2 },
      { name: 'Clamp', quantity: 1 },
      { name: 'Cable de poder', quantity: 1 },
    ]);
  });

  it('creates the act on the SGC form, records one event per equipment and escapes the text', async () => {
    const db = fakeDb();
    const r = await createAct(db as never, access, { kind: 'customer_delivery', purpose: 'comodato', equipmentIds: [1, 2], recipientName: '<b>Ana</b>' }, { email: 'Byron@OLP.com' }, 'Byron Guerrero');
    expect(r.number).toMatch(/^FR-002-/);
    expect(db.events.map((e) => [e.id_biomed_equipo, e.accion, e.actor_email])).toEqual([
      [1, 'customer_delivery_act', 'byron@olp.com'],
      [2, 'customer_delivery_act', 'byron@olp.com'],
    ]);
    expect(r.html).toContain('OLP-GCC-04-FR-002');
    expect(r.html).toContain('Versión: 1');
    expect(r.html).toContain('Comodato');
    expect(r.html).toContain('&lt;b&gt;Ana&lt;/b&gt;');
    await expect(createAct(db as never, access, { kind: 'staff_delivery', equipmentIds: [1, 3], recipientName: 'Ana' }, { email: 'a@b.c' }, 'A')).rejects.toMatchObject({ status: 409 });
    await expect(createAct(db as never, { ...access, canUse: false }, { kind: 'staff_delivery', equipmentIds: [1], recipientName: 'Ana' }, { email: 'a@b.c' }, 'A')).rejects.toMatchObject({ status: 403 });
  });

  it('a technical visit lists findings per serial and the total spare parts', () => {
    const input = parseActInput({ kind: 'technical_visit', equipmentIds: [1, 2], recipientName: 'Jefe', findings: { 1: { finding: 'Sin clamp', parts: [{ name: 'Clamp', quantity: 2 }] } } });
    const html = actHtml(input, equipment, { code: 'OLP-GCC-04-FR-010', title: 'VISITA TECNICA', version: null }, { companyName: 'OLP', actorName: 'Byron', generatedAt: new Date('2026-12-15T15:00:00Z'), number: 'FR-010-1' });
    expect(html).toContain('Listado total de repuestos requeridos');
    expect(html).toContain('Sin clamp');
    expect(html).toContain('Sin novedad');
    expect(html).toContain('Versión: —');
  });
});

import { hiddenInventoryCompanies, isInventoryHidden } from '../visibility';

describe('Biomedical · inventory hidden until the audit', () => {
  it('reads the company ids from the environment', () => {
    expect([...hiddenInventoryCompanies({ BIOMED_INVENTORY_HIDDEN_COMPANIES: ' 3, x,7 ' })]).toEqual([3, 7]);
    expect(isInventoryHidden(3, { BIOMED_INVENTORY_HIDDEN_COMPANIES: '3' })).toBe(true);
    expect(isInventoryHidden(3, {})).toBe(false);
  });
});
