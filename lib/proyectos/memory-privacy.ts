import { hasPersonalData } from '../agent-talks/personal-data';
import { hideSecrets } from '../chat/hide-secrets';
import { memoryLine, type MemoryInput } from './project-memory-rules';

/** What must never enter the memory of a project, which every member and every agent of the project reads: passwords, keys and personal data (Ley 1581). */

/** What the filter leaves in the place of a secret. An item that already has it can be corrected and saved again. */
const MASK = '[dato reservado]';

export function hasSecret(text: string): boolean {
  const plain = text.replaceAll(MASK, 'x');
  return hideSecrets(plain) !== plain;
}

/** The reason to refuse the item, for the person who writes it, or null. It reads the whole line, because the name can be in "responsible". */
export function memoryProblem(m: Pick<MemoryInput, 'kind' | 'body' | 'responsible'>): string | null {
  const line = memoryLine(m);
  if ([line, m.body, m.responsible ?? ''].some(hasSecret)) return 'El texto parece tener una contraseña o una llave de acceso. La memoria la leen todos los miembros: quite ese dato.';
  if ([line, m.body, `${m.responsible ?? ''} ${m.body}`].some(hasPersonalData)) {
    return 'El texto parece tener datos personales protegidos por la Ley 1581 (pagos, salud, cuentas, sanciones, identificación o dirección de una persona). Quite ese dato.';
  }
  return null;
}
