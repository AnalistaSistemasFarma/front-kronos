import { describe, expect, it } from 'vitest';
import { dbErrorDetail } from '../dbError';

describe('dbErrorDetail', () => {
  it('keeps the SQL Server message from a Prisma raw query error', () => {
    const err = {
      code: 'P2010',
      meta: { message: 'Code: `547`. Message: `The INSERT statement conflicted with the CHECK constraint "CK_it_software_category".`' },
    };
    expect(dbErrorDetail(err)).toBe('The INSERT statement conflicted with the CHECK constraint "CK_it_software_category".');
  });

  it('hides connection problems and handles empty errors', () => {
    expect(dbErrorDetail(new Error('Login failed for user x'))).toBe('Error de conexión con la base de datos.');
    expect(dbErrorDetail(null)).toBeNull();
    expect(dbErrorDetail(new Error('Invalid column name \'version\'.'))).toBe("Invalid column name 'version'.");
  });
});
