import { compare } from 'bcryptjs';
import { describe, expect, it } from 'vitest';
import { generateReportPassword, newReportPassword } from './password';
import { REPORT_PASSWORD_ALPHABET, REPORT_PASSWORD_LENGTH, isReportPasswordHash } from './rules';

describe('Nexo GSS: contraseña generada con crypto', () => {
  it('24 caracteres del alfabeto y distintas cada vez', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const password = generateReportPassword();
      expect(password).toHaveLength(REPORT_PASSWORD_LENGTH);
      for (const ch of password) expect(REPORT_PASSWORD_ALPHABET).toContain(ch);
      seen.add(password);
    }
    expect(seen.size).toBe(50);
  });

  it('hash bcrypt $2b$ costo 12 que valida la contraseña', async () => {
    const { password, hash } = await newReportPassword();
    expect(hash.startsWith('$2b$12$')).toBe(true);
    expect(isReportPasswordHash(hash)).toBe(true);
    expect(await compare(password, hash)).toBe(true);
  });
});
