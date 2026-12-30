import { expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ agent: vi.fn(), send: vi.fn() }));
vi.mock('../../prisma', () => ({ prisma: { agent: { findUnique: m.agent } } }));
vi.mock('../../notifications', () => ({ createAndSendNotifications: m.send }));

import { notifyCard } from '../notify-card';

it('sends a push that opens the chat of the agent, and never fails', async () => {
  m.agent.mockResolvedValue({ code: 'other', display_name: 'Other' });
  await notifyCard('op@example.com', 2);
  expect(m.send).toHaveBeenCalledWith(['op@example.com'], expect.objectContaining({ title: 'Other', url: '/process/chat/other' }), { skipBell: true });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  m.send.mockRejectedValue(new Error('down'));
  await expect(notifyCard('op@example.com', 2)).resolves.toBeUndefined();
});
