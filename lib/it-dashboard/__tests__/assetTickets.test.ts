import { describe, expect, it } from 'vitest';
import { ticketSubject, validateAssetTicket } from '../assetTickets';

const valid = {
  caseType: 'Incidente',
  priority: 'Alta',
  site: 'Administrativa',
  subject: 'No enciende',
  description: 'El equipo no enciende desde esta mañana.',
  categoryId: 5,
  subcategoryId: 58,
  activityId: 224,
  departmentId: 10,
};

describe('asset tickets', () => {
  it('accepts a complete ticket with or without technician', () => {
    const r = validateAssetTicket(valid);
    expect(r.ok && r.value.technicianId).toBe(null);
    const t = validateAssetTicket({ ...valid, technicianId: '12' });
    expect(t.ok && t.value.technicianId).toBe(12);
  });

  it('reports missing fields', () => {
    const r = validateAssetTicket({ caseType: 'Otro' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors)).toEqual(expect.arrayContaining(['caseType', 'subject', 'description', 'categoryId', 'departmentId']));
  });

  it('prefixes the asset label in the subject once', () => {
    expect(ticketSubject({ label: 'GSS-PC-012', name: 'Portátil' }, 'No enciende')).toBe('[GSS-PC-012] No enciende');
    expect(ticketSubject({ label: 'GSS-PC-012', name: null }, '[GSS-PC-012] No enciende')).toBe('[GSS-PC-012] No enciende');
    expect(ticketSubject({ label: null, name: null }, 'Algo')).toBe('Algo');
  });
});
