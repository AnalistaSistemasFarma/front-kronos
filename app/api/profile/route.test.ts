import { beforeEach, describe, expect, it, vi } from 'vitest';
import { changedPhotoUrl } from '../../../lib/profile/photoUrl';

const db = vi.hoisted(() => ({ find: vi.fn(), update: vi.fn(), log: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { email: 'a@example.com' } }) }));
vi.mock('../auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('../../../lib/auth/sessionUserCache', () => ({ forgetSessionUser: () => undefined }));
vi.mock('../../../lib/prisma', () => ({ prisma: { user: { findUnique: db.find, update: db.update }, userAuditLog: { create: db.log } } }));

import { PUT } from './route';

const PHOTOS = {
  'uploaded photo': 'data:image/png;base64,AAAA',
  'drawn avatar': '/api/avatar/user/u-1?v=1700000000000',
  'external URL': 'https://example.com/photo.png',
};

describe('PUT /api/profile from the account form', () => {
  beforeEach(() => {
    db.find.mockReset();
    db.update.mockReset().mockResolvedValue({ id: 'u-1' });
    db.log.mockReset();
  });

  for (const [kind, image] of Object.entries(PHOTOS)) {
    // The field shows the external URL, or nothing for a photo the app manages.
    it(`keeps the ${kind} when only the name changes`, async () => {
      db.find.mockResolvedValue({ id: 'u-1', name: 'Ana', email: 'a@example.com', image });
      const form = new FormData();
      form.append('name', 'Ana Maria');
      form.append('email', 'a@example.com');
      const photo = changedPhotoUrl(image.startsWith('https:') ? image : '', image);
      if (photo) form.append('image', photo);
      const res = await PUT(new Request('http://localhost/api/profile', { method: 'PUT', body: form }) as never);
      expect(res.status).toBe(200);
      const { data } = db.update.mock.calls[0][0];
      expect(data).toEqual({ name: 'Ana Maria', email: 'a@example.com' });
    });
  }

  it.each([
    ['google:Montserrat@500', 200],
    ['sapsend', 200],
    ['google:No Such Font', 400],
    ['google:Lato@700', 400],
  ])('checks the interface font %s', async (uiFont, status) => {
    db.find.mockResolvedValue({ id: 'u-1', name: 'Ana', email: 'a@example.com', image: null });
    const form = new FormData();
    form.append('name', 'Ana');
    form.append('email', 'a@example.com');
    form.append('uiFont', uiFont);
    const res = await PUT(new Request('http://localhost/api/profile', { method: 'PUT', body: form }) as never);
    expect(res.status).toBe(status);
  });
});
