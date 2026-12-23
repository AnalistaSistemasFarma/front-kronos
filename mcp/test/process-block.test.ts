import { describe, expect, it } from 'vitest';
import { processBlockMessage as appMessage } from '../../lib/requests-general/processBlock.js';
import { activeBlockMessage, processBlockMessage } from '../src/processBlock.js';

describe('temporary block in the MCP server', () => {
  it('writes the same sentence as the application', () => {
    for (const reason of ['Cierre', 'Cierre de mes. Vuelva pronto', '¿Mantenimiento?', 'Cierre.']) {
      for (const end of ['2027-01-12T05:00:00.000Z', '2026-12-24T22:05:00.000Z', '2026-12-24T05:30:00.000Z']) {
        expect(processBlockMessage(reason, end)).toBe(appMessage(reason, end));
      }
    }
  });
  it('is open without rows and blocked with one', async () => {
    expect(await activeBlockMessage({ $queryRaw: async () => [] } as never, 10)).toBeNull();
    const tx = { $queryRaw: async () => [{ reason: 'Cierre', ends_at: '2027-01-12T05:00:00.000Z' }] } as never;
    expect(await activeBlockMessage(tx, 10)).toBe('Este módulo está bloqueado por: Cierre. Estará disponible el 12 de enero de 2027.');
  });
});
