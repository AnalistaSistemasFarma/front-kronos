import { describe, expect, it } from 'vitest';
import { describeAuthor, settingsChange } from '../authors';

describe('who made a change', () => {
  it('shows a person with the photo and says when it is a test or the system', () => {
    expect(describeAuthor('a@b.co', { name: ' Ana Pérez ', image: '/x.png' })).toEqual({ name: 'Ana Pérez', avatarUrl: '/x.png', kind: 'person' });
    expect(describeAuthor('a@b.co', undefined)).toEqual({ name: 'a@b.co', avatarUrl: null, kind: 'person' });
    expect(describeAuthor('qa.controls@b.co', { name: 'QA Controles', image: '/x.png' }).kind).toBe('test');
    expect(describeAuthor('agente.x@b.co', undefined)).toEqual({ name: 'Sistema', avatarUrl: null, kind: 'system' });
    expect(describeAuthor('publish-connections', undefined).kind).toBe('system');
  });

  it('says only what changed in the settings', () => {
    const before = { enabled: true, turnsPerDay: 100, deciderEnabled: true };
    expect(settingsChange(before, { ...before, turnsPerDay: 5000 })).toEqual(['Tope diario de turnos: antes 100, ahora 5.000.']);
    expect(settingsChange(before, { ...before, enabled: false })).toEqual(['El agente: antes encendido, ahora apagado.']);
    expect(settingsChange(before, before)).toEqual(['Se guardó sin cambios.']);
  });
});
