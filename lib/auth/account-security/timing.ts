import bcrypt from 'bcryptjs';

/**
 * Same cost as a real password check when the account does not exist (or has no password), so
 * the response time does not reveal which emails exist. Cost 12 = the cost used to store passwords.
 */
let dummyHash: string | null = null;

export async function equalizeMissingUserTiming(password: string): Promise<void> {
  try {
    dummyHash ??= await bcrypt.hash('synerlink-missing-account', 12);
    await bcrypt.compare(password, dummyHash);
  } catch {
    /* timing only: never break the login */
  }
}
