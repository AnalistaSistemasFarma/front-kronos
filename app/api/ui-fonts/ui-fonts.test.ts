import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn(), read: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: mocks.session }));
vi.mock('../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../lib/theme/uiFontStore', () => ({ readUiFont: mocks.read }));

import { GET } from './[family]/[file]/route';

const get = (family = 'Open%20Sans', file = 'variable') =>
  GET(new Request('http://localhost/x') as never, { params: Promise.resolve({ family, file }) });

describe('GET /api/ui-fonts/<family>/<file>', () => {
  beforeEach(() => {
    mocks.session.mockReset().mockResolvedValue({ user: { email: 'a@example.com' } });
    mocks.read.mockReset().mockResolvedValue(Buffer.from('wOF2'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('needs a session', async () => {
    mocks.session.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it('returns the file for one year', async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(mocks.read).toHaveBeenCalledWith('Open Sans', 'variable');
    expect(response.headers.get('content-type')).toBe('font/woff2');
    expect(response.headers.get('cache-control')).toContain('immutable');
  });

  it('answers 404 outside the list, also for a malformed name', async () => {
    mocks.read.mockResolvedValue(null);
    expect((await get('Other')).status).toBe(404);
    expect((await get('%E0%A4%A')).status).toBe(404);
  });

  it('does not let the browser keep a failure', async () => {
    mocks.read.mockRejectedValue(new Error('offline'));
    const response = await get();
    expect(response.status).toBe(502);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});
