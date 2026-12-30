import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ celebrate: vi.fn(), toast: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: { custom: m.toast } }));
vi.mock('../ui/celebrate', () => ({ celebrate: m.celebrate }));
vi.mock('../../components/ui/ClosureNotificationToast', () => ({ ClosureNotificationToast: () => null }));
vi.mock('../../components/ui/StillCelebration', () => ({ StillCelebration: () => null }));

import { showClosureNotification } from './showClosureNotification';

describe('showClosureNotification', () => {
  beforeEach(() => vi.clearAllMocks());

  it('celebrates each kind with its own switch', () => {
    for (const type of ['ticket', 'request', 'activity'] as const) showClosureNotification({ type, celebrated: true });
    expect(m.celebrate.mock.calls).toEqual([['ticket'], ['request'], ['task']]);
  });

  it('shows the notice without emojis when it is cancelled or the server said no', () => {
    showClosureNotification({ type: 'ticket', status: 'cancelled', celebrated: true });
    showClosureNotification({ type: 'request', celebrated: false });
    expect(m.toast).toHaveBeenCalledTimes(2);
    expect(m.celebrate).not.toHaveBeenCalled();
  });
});
