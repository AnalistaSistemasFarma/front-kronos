import { describe, expect, it, vi } from 'vitest';

vi.mock('mssql', () => ({ default: {} }));
vi.mock('../../dbconfig.js', () => ({ default: {} }));

import { missingAuthorizerMessage } from './authorizers';

describe('missingAuthorizerMessage', () => {
  it('returns null when every authorization task has somebody', () => {
    expect(missingAuthorizerMessage({ tasks: [{ task: 'A', authorizers: 2 }], departments: ['LOGÍSTICA'] })).toBeNull();
  });

  it('names the department when its pool is empty', () => {
    expect(missingAuthorizerMessage({ tasks: [{ task: 'A', authorizers: 0 }], departments: ['LOGÍSTICA'] })).toMatch(
      /LOGÍSTICA/
    );
  });

  it('requires every level of the flow to have somebody', () => {
    const tasks = [
      { task: 'A', authorizers: 1 },
      { task: 'B', authorizers: 0 },
    ];
    expect(missingAuthorizerMessage({ tasks, departments: ['LOGÍSTICA'] })).not.toBeNull();
  });

  it('explains that the requester has no department', () => {
    expect(missingAuthorizerMessage({ tasks: [{ task: 'A', authorizers: 0 }], departments: [] })).toMatch(
      /no tiene departamento/
    );
  });

  it('rejects a process without an active authorization task', () => {
    expect(missingAuthorizerMessage({ tasks: [], departments: ['LOGÍSTICA'] })).toMatch(/tarea de autorización/);
  });
});
