import { describe, expect, it } from 'vitest';
import { taskStatusLabel } from '../taskStatus';

describe('taskStatusLabel', () => {
  it('shows an open task as in progress', () => {
    expect(taskStatusLabel('Abierto')).toBe('En progreso');
    expect(taskStatusLabel(' abierto ')).toBe('En progreso');
  });

  it('keeps the other statuses', () => {
    expect(taskStatusLabel('Sin Empezar')).toBe('Sin Empezar');
    expect(taskStatusLabel('Resuelto')).toBe('Resuelto');
    expect(taskStatusLabel(null)).toBe('');
  });
});
