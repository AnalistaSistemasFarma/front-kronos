import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { deployNeeded } from './deploy-needed.mjs';
import { open, seal } from './release-pack.mjs';

describe('deployNeeded', () => {
  it('skips changes outside the app', () => {
    expect(deployNeeded(['docs/a.md', 'e2e/chat/a.spec.ts', 'puente-hilos/src/a.mjs', 'lib/x/__tests__/a.test.ts', '.github/workflows/ci.yml'])).toBe(false);
  });
  it('deploys the app, the MCP, the schema, unknown files and an empty list', () => {
    for (const p of ['app/page.tsx', 'mcp/src/db.ts', 'prisma/schema.prisma', 'public/a.md', 'new-file', '.github/workflows/deploy-testing.yml']) expect(deployNeeded(['docs/a.md', p]), p).toBe(true);
    expect(deployNeeded([])).toBe(true);
  });
});

describe('release package', () => {
  const data = randomBytes(5000);
  it('opens only with its key and only untouched', () => {
    const packed = seal(data, 'key');
    expect(open(packed, 'key').equals(data)).toBe(true);
    expect(() => open(packed, 'other')).toThrow();
    packed[packed.length - 1] ^= 1;
    expect(() => open(packed, 'key')).toThrow();
    expect(() => seal(data, '')).toThrow();
  });
});
