import { describe, expect, it } from 'vitest';
import { markdownToPlainText } from '../markdown-plain';

describe('markdownToPlainText', () => {
  it('returns empty for null, undefined and blank text', () => {
    expect(markdownToPlainText(null)).toBe('');
    expect(markdownToPlainText(undefined)).toBe('');
    expect(markdownToPlainText('   \n ')).toBe('');
  });

  it('keeps plain text as is', () => {
    expect(markdownToPlainText('Proyecto de compras OLP')).toBe('Proyecto de compras OLP');
  });

  it('removes headings, emphasis, code and links', () => {
    expect(markdownToPlainText('# Título\n**Negrita** y *cursiva* con `código` y [enlace](https://x.com)')).toBe(
      'Título Negrita y cursiva con código y enlace'
    );
  });

  it('removes list markers, quotes and rules', () => {
    expect(markdownToPlainText('- uno\n2. dos\n> cita\n---\n* tres')).toBe('uno dos cita tres');
  });

  it('flattens tables and drops the separator row', () => {
    expect(markdownToPlainText('| a | b |\n|---|---|\n| 1 | 2 |')).toBe('a · b 1 · 2');
  });

  it('does not treat snake_case or math as emphasis', () => {
    expect(markdownToPlainText('campo id_project y 2 * 3 * 4')).toBe('campo id_project y 2 * 3 * 4');
  });

  it('drops code fences but keeps their content', () => {
    expect(markdownToPlainText('```sql\nSELECT 1\n```')).toBe('SELECT 1');
  });
});
