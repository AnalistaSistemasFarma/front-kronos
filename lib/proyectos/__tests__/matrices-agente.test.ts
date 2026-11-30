import { describe, expect, it } from 'vitest';
import { agentMatrixName } from '../matrices-agente';

describe('agentMatrixName', () => {
  it('drops the extension and a trailing date so updates land on the same matrix', () => {
    expect(agentMatrixName('checklist-validacion-sgc-synerlink-2026-11-30.xlsx')).toBe('checklist validacion sgc synerlink');
    expect(agentMatrixName('checklist-validacion-sgc-synerlink.xlsx')).toBe('checklist validacion sgc synerlink');
    expect(agentMatrixName('Matriz importaciones (2026-12-01).csv')).toBe('Matriz importaciones');
  });

  it('keeps a name that is only a date', () => {
    expect(agentMatrixName('2026-11-30.csv')).toBe('2026-11-30');
  });
});
