import { expect, test, type Page } from '@playwright/test';

/** Login version C (2026-12-25): brand panel, fixed colors and every way to sign in. */
const CAPTURES = process.env.CAPTURAS_DIR;

async function open(page: Page, theme: 'light' | 'dark') {
  await page.addInitScript((mode) => {
    localStorage.setItem('theme', mode);
    // Palette of the last person who used this browser: it must not reach the login.
    localStorage.setItem('theme-palette', 'custom:#b4532a:#5c7a29');
  }, theme);
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Entrar con Face ID o huella' })).toBeVisible();
}

const SCREENS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'small-phone', width: 320, height: 568 },
  { name: 'desktop', width: 1440, height: 900 },
];

for (const screen of SCREENS) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${screen.name} ${theme}`, async ({ page }) => {
      await page.setViewportSize(screen);
      await open(page, theme);
      const email = page.getByLabel('Correo electrónico', { exact: true }).first();
      await expect(email).toHaveCSS('background-color', theme === 'dark' ? 'rgb(31, 40, 64)' : 'rgb(255, 255, 255)');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screen.width);
      if (screen.name === 'phone') {
        await expect(page.getByRole('button', { name: 'Entrar con Face ID o huella' })).toBeInViewport({ ratio: 1 });
      }
      if (CAPTURES) await page.screenshot({ path: `${CAPTURES}/login-${screen.name}-${theme}.png` });
    });
  }
}

test('a wrong password keeps the data and says what to do', async ({ page }) => {
  await page.route('**/api/auth/callback/credentials**', (r) =>
    r.fulfill({ status: 401, json: { url: 'http://127.0.0.1:3100/login?error=CredentialsSignin' } })
  );
  await open(page, 'light');
  const email = page.getByLabel('Correo electrónico', { exact: true }).first();
  const password = page.getByLabel('Contraseña', { exact: true }).first();
  await email.fill('laura@gsslatam.com');
  await password.fill('incorrecta');
  await page.getByRole('button', { name: 'Mostrar contraseña' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await password.press('Enter');
  await expect(page.getByText('El correo o la contraseña no coinciden')).toBeVisible();
  await expect(email).toHaveValue('laura@gsslatam.com');
});

test('the theme button works', async ({ page }) => {
  await open(page, 'light');
  await page.getByRole('button', { name: 'Cambiar a tema oscuro' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
});
