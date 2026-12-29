import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * The reading gate opens threads of retired agents. This list is closed: a route that writes,
 * notifies an agent or starts a call must keep the strict gate.
 */
const READING = [
  'app/api/chat/attachments/[id]/vista/route.ts',
  'app/api/chat/conversations/[id]/attachments/route.ts',
  'app/api/chat/conversations/[id]/messages/route.ts',
  'app/api/chat/conversations/[id]/poll/route.ts',
  'app/api/chat/conversations/[id]/read/route.ts',
  'app/api/chat/conversations/[id]/route.ts',
  'app/api/chat/conversations/[id]/status/route.ts',
];
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name === 'route.ts' ? [join(dir, e.name)] : []));

describe('who uses the reading gate', () => {
  it('only the known routes', () => {
    const users = walk('app/api').filter((f) => readFileSync(f, 'utf8').includes('guardConversationForReading'));
    expect(users.sort()).toEqual(READING);
  });

  it('sending a message keeps the strict gate', () => {
    const source = readFileSync('app/api/chat/conversations/[id]/messages/route.ts', 'utf8');
    const post = source.slice(source.indexOf('export async function POST'));
    expect(post).toContain('await guardConversation(id)');
    expect(post).not.toContain('guardConversationForReading');
  });
});
