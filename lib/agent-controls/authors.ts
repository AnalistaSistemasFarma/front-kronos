/** Who made a change, for the screen. A test user and an automatic change are never shown as a person. */

export interface ChangeAuthor {
  name: string;
  avatarUrl: string | null;
  kind: 'person' | 'test' | 'system';
}

export function describeAuthor(email: string, user: { name: string | null; image: string | null } | undefined): ChangeAuthor {
  const mail = email.trim().toLowerCase();
  if (!mail.includes('@') || mail.startsWith('agente.')) return { name: 'Sistema', avatarUrl: null, kind: 'system' };
  const name = user?.name?.trim() || email;
  if (mail.startsWith('qa.') || /^qa\b/i.test(name)) return { name, avatarUrl: null, kind: 'test' };
  return { name, avatarUrl: user?.image || null, kind: 'person' };
}

/** What changed in the settings, in words. Only what is different. */
export function settingsChange(before: Record<string, unknown> | null, after: Record<string, unknown> | null): string[] {
  const number = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('es-CO') : '—');
  const words: Array<[string, string, (v: unknown) => string]> = [
    ['enabled', 'El agente', (v) => (v ? 'encendido' : 'apagado')],
    ['turnsPerDay', 'Tope diario de turnos', number],
    ['deciderEnabled', 'Respuesta rápida', (v) => (v ? 'activa' : 'inactiva')],
  ];
  const lines = words.filter(([key]) => before?.[key] !== after?.[key]).map(([key, label, say]) => `${label}: antes ${say(before?.[key])}, ahora ${say(after?.[key])}.`);
  return lines.length ? lines : ['Se guardó sin cambios.'];
}
