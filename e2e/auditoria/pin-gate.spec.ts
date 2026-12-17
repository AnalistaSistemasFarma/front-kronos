import { expect, test, type BrowserContext } from '@playwright/test';
import { encode } from 'next-auth/jwt';
import { addUnlockCookie, ciPinHash, unlockToken } from './agent-audit-unlock';

/**
 * Agent audit module PIN (step-up, 2026-12-17).
 *
 * - API without session: 401.
 * - API with a session but without the unlock: 403 AGENT_AUDIT_PIN_REQUIRED (middleware),
 *   also with a forged, expired-shape or other-user unlock cookie.
 * - Page with a session but without the unlock: the PIN form instead of the module.
 * - Page with a valid unlock: the module renders (its API is mocked; CI has no database).
 */

const SECRET = process.env.NEXTAUTH_SECRET;
const REMOTO = Boolean(process.env.E2E_BASE_URL);

async function session(context: BrowserContext, baseURL: string) {
  const token = await encode({
    secret: SECRET!,
    token: { email: 'auditor.pruebas@gsslatam.com', name: 'Auditor de Pruebas', sub: 'u-qa', kronosUserId: 'u-qa', role: 'user' },
  });
  const u = new URL(baseURL);
  await context.addCookies([{ name: 'next-auth.session-token', value: token, domain: u.hostname, path: '/', httpOnly: true, sameSite: 'Lax' }]);
}

test.describe('PIN de auditoría · sin sesión', () => {
  test('el API del módulo responde 401', async ({ request }) => {
    for (const url of ['/api/chat/auditoria', '/api/chat/auditoria/skills', '/api/chat/auditoria/inventario']) {
      expect((await request.get(url, { maxRedirects: 0 })).status(), url).toBe(401);
    }
  });
});

test.describe('PIN de auditoría · con sesión', () => {
  test.skip(!SECRET || REMOTO || !ciPinHash(), 'Requiere NEXTAUTH_SECRET y AGENT_AUDIT_PIN_FILE del servidor local (CI).');

  test.beforeEach(async ({ context, baseURL }) => {
    await session(context, baseURL!);
  });

  test('sin desbloqueo el API responde 403 con el código del PIN', async ({ page }) => {
    for (const url of ['/api/chat/auditoria', '/api/chat/auditoria/hoja-de-vida/galileo', '/api/chat/auditoria/vulnerabilidades/criticas']) {
      const res = await page.request.get(url, { maxRedirects: 0 });
      expect(res.status(), url).toBe(403);
      expect((await res.json()).code).toBe('AGENT_AUDIT_PIN_REQUIRED');
    }
    const post = await page.request.post('/api/chat/auditoria/inventario/escanear', { maxRedirects: 0 });
    expect(post.status()).toBe(403);
  });

  test('un desbloqueo de otra persona, de otra sesión o adulterado no sirve', async ({ context, baseURL, page }) => {
    for (const value of [
      await unlockToken(SECRET!, 'u-otro'),
      await unlockToken(SECRET!, 'u-qa', 12345),
      await unlockToken('otro-secreto', 'u-qa'),
      `${(await unlockToken(SECRET!, 'u-qa')).slice(0, -3)}abc`,
    ]) {
      await addUnlockCookie(context, baseURL!, value);
      const res = await page.request.get('/api/chat/auditoria/skills', { maxRedirects: 0 });
      expect(res.status()).toBe(403);
    }
  });

  test('sin desbloqueo la página muestra el formulario del PIN', async ({ page }) => {
    await page.goto('/process/chat/auditoria');
    await expect(page.getByTestId('agent-audit-pin-input')).toBeVisible();
    await expect(page.getByText('Este módulo exige el PIN de auditoría')).toBeVisible();
    await page.goto('/process/chat/auditoria/inventario/galileo');
    await expect(page.getByTestId('agent-audit-pin-input')).toBeVisible();
  });

  test('un desbloqueo con otro PIN (cambiado) vuelve a pedir el PIN en la página', async ({ context, baseURL, page }) => {
    await addUnlockCookie(context, baseURL!, await unlockToken(SECRET!, 'u-qa', 0, 'huella-de-otro-pin'));
    await page.goto('/process/chat/auditoria');
    await expect(page.getByTestId('agent-audit-pin-input')).toBeVisible();
  });

  test('con desbloqueo válido la página del módulo se abre', async ({ context, baseURL, page }) => {
    await addUnlockCookie(context, baseURL!, await unlockToken(SECRET!, 'u-qa'));
    await page.route('**/api/chat/auditoria/skills**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ agentes: [], skills: [] }) })
    );
    await page.goto('/process/chat/auditoria/skills');
    await expect(page.getByTestId('agent-audit-pin-input')).toHaveCount(0);
  });
});
