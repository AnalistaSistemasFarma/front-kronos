import { expect, test, type Page } from '@playwright/test';

/**
 * SGC documental · «Nuevo documento» (2026-12-18), with session, against PRUEBAS (KRONOSDB_PRUEBAS).
 * The default session (qa.sgc, Quality of One Latam Pharma) sees the button on the entry page; a person without
 * document management or Quality does not (simulated by rewriting GET /api/sgc/access in the browser only).
 * The form shows the field messages before sending and creates the request through POST /api/sgc/requests.
 * The test request is cancelled at the end.
 */
const OLP = 3;

async function chooseOption(page: Page, testId: string, option: string | RegExp) {
  await page.getByTestId(testId).click();
  await page.getByRole('option', { name: option }).first().click();
}

test.describe('SGC · Nuevo documento (con sesión)', () => {
  test('[SGC-REQ-187] the entry page shows «Nuevo documento» with document management or Quality and it opens the form', async ({ page }) => {
    await page.goto(`/process/sgc-documental?empresa=${OLP}`);
    const button = page.getByTestId('sgc-nuevo-documento');
    await expect(button).toBeVisible({ timeout: 45_000 });
    await expect(button).toHaveText(/Nuevo documento/);
    await button.click();
    await page.waitForURL(/\/process\/sgc-documental\/solicitudes\/nueva\?empresa=3/, { timeout: 45_000 });
    await expect(page.getByTestId('sgc-nueva-formulario')).toBeVisible({ timeout: 45_000 });
  });

  test('[SGC-REQ-187] without document management or Quality the button is hidden', async ({ page }) => {
    await page.route('**/api/sgc/access', async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as { companies?: Array<Record<string, unknown>> };
      for (const c of body.companies ?? []) Object.assign(c, { canManage: false, canQuality: false, canAdminFlows: false, canRead: true });
      await route.fulfill({ response: res, json: body });
    });
    await page.goto(`/process/sgc-documental?empresa=${OLP}`);
    await expect(page.getByTestId('sgc-mis-pendientes')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId('sgc-nuevo-documento')).toHaveCount(0);
  });

  test('[SGC-REQ-187] the form marks missing fields and creates the request through the existing API', async ({ page }) => {
    await page.goto(`/process/sgc-documental/solicitudes/nueva?empresa=${OLP}`);
    await expect(page.getByTestId('sgc-nueva-asunto')).toBeVisible({ timeout: 45_000 });
    await page.getByTestId('sgc-nueva-crear').click();
    await expect(page.getByTestId('sgc-nueva-errores')).toContainText('Revise');
    await expect(page.getByText('Escriba el nombre del documento (mínimo 5 caracteres).')).toBeVisible();

    // Process and type from the company catalog (PRUEBAS has GCC, not GC): GC/PR when they exist, else the first one.
    const cat = (await (await page.request.get(`/api/sgc/catalogs?company=${OLP}`)).json()) as { processes: { code: string }[]; documentTypes: { code: string }[] };
    const proc = cat.processes.find((p) => p.code === 'GC') ?? cat.processes[0];
    const type = cat.documentTypes.find((t) => t.code === 'PR') ?? cat.documentTypes[0];
    const exact = (code: string) => new RegExp(`^${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · `);
    await chooseOption(page, 'sgc-nueva-proceso', exact(proc.code));
    await chooseOption(page, 'sgc-nueva-tipo-documental', exact(type.code));
    await page.getByTestId('sgc-nueva-asunto').fill(`E2E nuevo documento ${new Date().toISOString()}`);
    await page.getByTestId('sgc-nueva-justificacion').fill('Prueba automática del botón Nuevo documento (datos de prueba, se cancela).');
    await chooseOption(page, 'sgc-nueva-capacitacion', 'No requiere capacitación');
    if (await page.getByTestId('sgc-campo-urgencia').count()) await chooseOption(page, 'sgc-campo-urgencia', /^Normal$/);
    const posted = page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/sgc/requests');
    await page.getByTestId('sgc-nueva-crear').click();
    const body = (await posted).postDataJSON() as Record<string, unknown>;
    expect(body).toMatchObject({ company: OLP, requestType: 'nuevo', requiresTraining: 'no' });
    await page.waitForURL(/\/process\/sgc-documental\/solicitudes\/\d+/, { timeout: 45_000 });
    const idRequest = Number(/solicitudes\/(\d+)/.exec(page.url())![1]);
    await page.request.post(`/api/sgc/requests/${idRequest}/cancel`, { data: { reason: 'Limpieza de la prueba e2e de Nuevo documento.' } });
  });
});
