import { describe, expect, it } from 'vitest';
import { AGENT_IMAGE_FIGURES } from '../../../mcp/src/agentImageFigures';
import { CABEZAS_FIGURA } from '../cabezas';

/** The MCP package cannot import the app's catalog, so it keeps its own list of ids. */
describe('drawn heads offered to the agents', () => {
  it('are exactly the heads of the app catalog', () => {
    expect([...AGENT_IMAGE_FIGURES].sort()).toEqual(CABEZAS_FIGURA.map((f) => f.id).sort());
  });
});
