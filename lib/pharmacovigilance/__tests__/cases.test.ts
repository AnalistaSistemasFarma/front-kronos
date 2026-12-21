import { describe, expect, it } from 'vitest';
import {
  caseStatusOf,
  cleanMessage,
  countByMonth,
  countByStatus,
  eventTitle,
  isCaseStatusKey,
  isClassificationKey,
  isEmailAddress,
  renderTemplate,
} from '../cases';
import { buildDossierHtml, escapeHtml, formatBogota, storedLocalToUtcIso } from '../dossier';
import { reporterContact } from '../fields';

describe('case statuses', () => {
  it('knows the statuses and falls back to «Recibido»', () => {
    expect(isCaseStatusKey('investigating')).toBe(true);
    expect(isCaseStatusKey('x')).toBe(false);
    expect(caseStatusOf('closed_invalid')).toMatchObject({ label: 'Cerrado — caso no procedente', closed: true });
    expect(caseStatusOf(null).key).toBe('received');
    expect(isClassificationKey('serious')).toBe(true);
    expect(isClassificationKey('grave')).toBe(false);
  });

  it('counts every status, including the empty ones', () => {
    const c = countByStatus(['received', 'received', 'closed_valid', null, 'unknown']);
    expect(c.received).toBe(4);
    expect(c.closed_valid).toBe(1);
    expect(c.in_review).toBe(0);
  });

  it('counts the last months, oldest first', () => {
    const now = new Date(2026, 11, 16);
    const months = countByMonth([new Date(2026, 11, 1), new Date(2026, 10, 30), new Date(2020, 0, 1)], now, 3);
    expect(months).toEqual([
      { month: '2026-10', count: 0 },
      { month: '2026-11', count: 1 },
      { month: '2026-12', count: 1 },
    ]);
  });

  it('titles the events', () => {
    expect(eventTitle({ type: 'status', statusKey: 'sent_to_manufacturer' })).toBe('Cambio de estado: Enviado al fabricante');
    expect(eventTitle({ type: 'email_in', statusKey: null })).toBe('Respuesta recibida por correo');
  });
});

describe('text helpers', () => {
  it('cleans control characters and trims', () => {
    expect(cleanMessage('  hola\u0000 mundo\n ')).toBe('hola mundo');
    expect(cleanMessage(5)).toBe('');
    expect(cleanMessage('abcdef', 3)).toBe('abc');
  });

  it('validates e-mail addresses', () => {
    expect(isEmailAddress('a@b.co')).toBe(true);
    expect(isEmailAddress('a@b')).toBe(false);
    expect(isEmailAddress('a b@c.co')).toBe(false);
    expect(isEmailAddress('a@@b.co')).toBe(false);
  });

  it('fills known template variables and keeps unknown ones', () => {
    expect(renderTemplate('Hola {{ reportante }}, radicado {{radicado}} {{otro}}', { reportante: 'Ana', radicado: 'FV-1-26' })).toBe(
      'Hola Ana, radicado FV-1-26 {{otro}}'
    );
  });

  it('reads the reporter contact by label', () => {
    expect(
      reporterContact([
        { label: 'Nombre completo del reportante', value: 'Ana Pérez' },
        { label: 'Correo electrónico del reportante', value: ' ana@x.co ' },
      ])
    ).toEqual({ name: 'Ana Pérez', email: 'ana@x.co' });
  });
});

describe('dossier', () => {
  it('converts Colombia stored dates and formats them in Bogotá', () => {
    expect(storedLocalToUtcIso(new Date('2026-12-11T15:34:00Z'))).toBe('2026-12-11T20:34:00.000Z');
    expect(formatBogota('2026-12-11T20:34:00.000Z')).toBe('11/12/2026 15:34');
    expect(formatBogota(null)).toBe('—');
  });

  it('escapes every value and shows the branded institutional layout', () => {
    const html = buildDossierHtml({
      caseNumber: 'FV-3-26',
      reportType: 'Farmacovigilancia',
      company: 'ONELATAMPHARMA',
      receivedAt: '2026-12-11T20:34:00.000Z',
      statusKey: 'closed_invalid',
      classification: 'unclassified',
      fields: [
        { label: 'Nombre completo', value: '<script>alert(1)</script>' },
        { label: 'Vacío', value: '' },
      ],
      sections: [
        { title: 'Datos del paciente', fields: [{ label: 'Nombre completo', value: '<script>alert(1)</script>' }] },
      ],
      events: [
        {
          id: 1,
          type: 'email_out',
          statusKey: 'investigating',
          visibility: 'reporter',
          channel: 'email',
          message: 'Hola\nmundo',
          emailTo: 'rep@x.co',
          emailSubject: 'Su reporte',
          createdByName: 'Referente',
          createdAt: '2026-12-11T20:36:00.000Z',
        },
      ],
      generatedBy: 'Ana',
      generatedAt: '2026-12-16T22:10:00.000Z',
      brand: {
        companyLabel: 'One Latam Pharma',
        primary: '#005ea8',
        secondary: '#794ab8',
        fontFamily: 'Arial, sans-serif',
        logoDataUrl: 'data:image/png;base64,aaa',
      },
      responsibleName: 'Daniel Quiroga',
      responsibleEmail: 'daniel.quiroga@gsslatam.com',
    });
    expect(html).toContain('Expediente FV-3-26');
    expect(html).toContain('One Latam Pharma');
    expect(html).toContain('Daniel Quiroga');
    expect(html).toContain('Documento confidencial');
    expect(html).toContain('Datos del paciente');
    expect(html).toContain('#005ea8');
    expect(html).toContain('data:image/png;base64,aaa');
    expect(html).toContain('Cerrado — caso no procedente');
    expect(html).toContain('Sin clasificar');
    expect(html).not.toContain('<script>');
    expect(html).toContain(escapeHtml('<script>alert(1)</script>'));
    expect(html).not.toContain('Vacío');
    expect(html).toContain('Vía correo');
    expect(html).toContain('Visible para el reportante');
    expect(html).toContain('Hola<br />mundo');
    expect(html).toContain('Expediente generado el 16/12/2026 17:10 por Ana.');
  });
});
