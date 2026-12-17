import { expect, test, type Page } from '@playwright/test';

/**
 * SGC documental · Sprint 2 CON SESIÓN, contra PRUEBAS (KRONOSDB_PRUEBAS):
 *   - el recorrido del flujo documental pasó a e2e/sgc/flujo-firma.firma.spec.ts
 *     (Sprint 3: cada paso se FIRMA con reautenticación, así que esa prueba
 *     escribe contraseñas y corre sin traza ni capturas);
 *   - administrador de flujos: se crea y se edita un flujo sin código, se
 *     publica y queda en el registro de cambios;
 *   - paridad visual de «Tareas documentales» con «Tareas Asignadas» de SynerLink.
 * La sesión la deja auth.setup.ts; aquí nunca se escribe una contraseña.
 */
const OLP = 3;

test.describe('SGC documental · Sprint 2 · administración de flujos validados', () => {
  // 2026-10-01: el administrador es copia de «Flujos de Trabajo» de SynerLink:
  // lista con filas clicables y vista interna por flujo (/flujos/<id>).
  test('[SGC-REQ-024][SGC-REQ-025][SGC-REQ-026] se crea y se edita un flujo SIN CÓDIGO, se publica y queda en el registro de cambios', async ({ page }) => {
    const code = `E2E${Date.now().toString(36).toUpperCase()}`.slice(0, 20);
    await page.goto(`/process/sgc-documental/flujos?empresa=${OLP}`);
    await expect(page.locator('[data-testid="sgc-flujo-fila"][data-code="DOC"]')).toBeVisible({ timeout: 45_000 });
    await page.getByTestId('sgc-flujo-nuevo').click();
    await page.getByTestId('sgc-nuevo-flujo-codigo').fill(code);
    await page.getByTestId('sgc-nuevo-flujo-nombre').fill('Flujo de prueba e2e (se puede ignorar)');
    await page.getByTestId('sgc-nuevo-flujo-siguiente').click();
    await page.getByTestId('sgc-nuevo-flujo-motivo').fill('Prueba automática del administrador de flujos (Sprint 2).');
    await page.getByTestId('sgc-nuevo-flujo-crear').click();

    // Vista interna del flujo nuevo: versión 1 en borrador.
    await expect(page).toHaveURL(/\/process\/sgc-documental\/flujos\/\d+/, { timeout: 45_000 });
    await expect(page.getByTestId('sgc-titulo')).toContainText(code);
    await expect(page.getByTestId('sgc-version-estado')).toHaveText('borrador');
    await page.getByTestId('sgc-flujo-editar').click();
    await page.getByTestId('sgc-flujo-tarea-nombre').nth(1).fill('Ejecución editada en e2e');
    await page.getByTestId('sgc-flujo-guardar').click();
    await page.getByTestId('sgc-modal-motivo').fill(`Cambio de nombre de la tarea (e2e ${code}).`);
    await page.getByTestId('sgc-modal-confirmar').click();
    await expect(page.getByTestId('sgc-flujos-mensaje')).toContainText('Cambios guardados en el borrador. Publíquelo para que aplique a las nuevas solicitudes.');
    await expect(page.getByTestId('sgc-flujo-tarea').nth(1)).toContainText('Ejecución editada en e2e');

    await page.getByTestId('sgc-flujo-publicar').click();
    await page.getByTestId('sgc-modal-motivo').fill(`Publicación de prueba (e2e ${code}).`);
    await page.getByTestId('sgc-modal-confirmar').click();
    await expect(page.getByTestId('sgc-flujos-mensaje')).toContainText('Versión publicada');
    await expect(page.getByTestId('sgc-version-estado')).toHaveText('vigente');
    // 2026-10-01: sobre la vigente, «Editar Flujo de Trabajo» sigue visible como en SynerLink:
    // pide el motivo, crea el borrador y entra directo a editarlo.
    await expect(page.getByTestId('sgc-flujo-editar')).toHaveText('Editar Flujo de Trabajo');
    await page.getByTestId('sgc-flujo-editar').click();
    await page.getByTestId('sgc-modal-motivo').fill(`Nueva versión de prueba (e2e ${code}).`);
    await page.getByTestId('sgc-modal-confirmar').click();
    await expect(page.getByTestId('sgc-version-estado')).toHaveText('borrador');
    await expect(page).toHaveURL(/version=2/);
    await expect(page.getByTestId('sgc-flujo-guardar')).toBeVisible();
    await expect(page.getByTestId('sgc-flujo-tarea-nombre').first()).toBeVisible();

    // Si ya hay borrador, desde la vigente el botón lo abre en edición sin volver a pedir motivo.
    await page.getByTestId('sgc-abrir-versiones').click();
    await page.locator('[data-testid="sgc-version-fila"][data-status="vigente"]').click();
    await expect(page.getByTestId('sgc-version-estado')).toHaveText('vigente');
    await page.getByTestId('sgc-flujo-editar').click();
    await expect(page.getByTestId('sgc-modal-motivo')).toHaveCount(0);
    await expect(page.getByTestId('sgc-version-estado')).toHaveText('borrador');
    await expect(page.getByTestId('sgc-flujo-guardar')).toBeVisible();

    // Se inactiva el flujo de prueba (dato del proceso) → se descarta el borrador.
    // El input del Switch de Mantine está oculto fuera de la vista: se pulsa su riel.
    await page.locator('.mantine-Switch-track').click();
    await expect(page.getByRole('switch')).not.toBeChecked();
    await page.getByTestId('sgc-flujo-guardar').click();
    await page.getByTestId('sgc-modal-motivo').fill(`Inactivar el flujo de prueba (e2e ${code}).`);
    await page.getByTestId('sgc-modal-confirmar').click();
    await expect(page.getByTestId('sgc-flujos-mensaje')).toContainText('Cambios guardados en el borrador');
    await page.getByTestId('sgc-flujo-descartar').click();
    await page.getByTestId('sgc-modal-motivo').fill(`Descartar borrador de prueba (e2e ${code}).`);
    await page.getByTestId('sgc-modal-confirmar').click();
    await expect(page.getByTestId('sgc-flujos-mensaje')).toContainText('Borrador descartado');
    await expect(page.getByTestId('sgc-version-estado')).toHaveText('vigente');
    await expect(page.getByTestId('sgc-flujo-cabecera')).toContainText('Inactivo');

    await page.getByTestId('sgc-abrir-registro').click();
    for (const reason of [`Publicación de prueba (e2e ${code}).`, `Cambio de nombre de la tarea (e2e ${code}).`, `Inactivar el flujo de prueba (e2e ${code}).`, `Descartar borrador de prueba (e2e ${code}).`]) {
      await expect(page.getByTestId('sgc-cambio').filter({ hasText: reason })).toBeVisible();
    }
  });
});

test.describe('SGC documental · Sprint 2 · paridad visual con SynerLink', () => {
  // 2026-12-17: both screens are on the SynerLink Panel kit (large h1 header and stat tiles, no header card).
  type Shape = { title: string; titleFont: string; kpis: string[]; kpiStyle: string; filters: string; headers: string[] };
  async function shape(page: Page): Promise<Shape> {
    return page.evaluate(() => {
      const h1 = document.querySelector('h1') as HTMLElement;
      const cs = (el: Element, props: string[]) => {
        const s = getComputedStyle(el);
        return props.map((p) => `${p}:${s.getPropertyValue(p)}`).join(';');
      };
      const tiles = [...document.querySelectorAll('[class*="statTile"]')] as HTMLElement[];
      const filtersTitle = [...document.querySelectorAll('h2, h3')].map((h) => h.textContent?.trim()).find((t) => t?.startsWith('Filtros')) ?? '';
      return {
        title: h1.textContent?.trim() ?? '',
        titleFont: cs(h1, ['font-size', 'font-weight', 'line-height', 'letter-spacing']),
        kpis: tiles.map((k) => k.querySelector('[class*="statLabel"]')?.textContent?.trim() ?? ''),
        kpiStyle: tiles[0] ? cs(tiles[0], ['border-radius', 'padding-top', 'background-color', 'box-shadow']) : '',
        filters: filtersTitle.toLowerCase(),
        headers: [...document.querySelectorAll('table th')].map((th) => th.textContent?.trim() ?? ''),
      };
    });
  }

  test('[SGC-REQ-032] «Tareas documentales» se ve igual que «Tareas Asignadas» de SynerLink (misma cabecera, indicadores, filtros y columnas)', async ({ page }, testInfo) => {
    // 2026-10-09 (#49abf32, fuera del SGC): «Tareas Asignadas» de SynerLink se unificó con
    // «Solicitudes Asignadas»; la ruta vieja redirige a assigned-requests?type=tasks.
    await page.goto('/process/request-general/assigned-requests?type=tasks');
    await expect(page.getByRole('heading', { level: 1, name: /Tareas Asignadas/ })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText(/^Lista de (Solicitudes y )?Tareas Asignadas/)).toBeVisible();
    const synerlink = await shape(page);
    await testInfo.attach('synerlink-tareas-asignadas.png', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

    await page.goto(`/process/sgc-documental/tareas?empresa=${OLP}`);
    await expect(page.getByTestId('bandeja-titulo')).toBeVisible({ timeout: 45_000 });
    const sgc = await shape(page);
    await testInfo.attach('sgc-tareas-documentales.png', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    await testInfo.attach('paridad.json', { body: JSON.stringify({ synerlink, sgc }, null, 2), contentType: 'application/json' });

    expect(sgc.title).toBe('Tareas documentales');
    expect(synerlink.title).toMatch(/Tareas Asignadas$/);
    // Computed style: the same as SynerLink (Panel kit title, stat tiles and filters).
    expect(sgc.titleFont).toBe(synerlink.titleFont);
    expect(sgc.kpiStyle).toBe(synerlink.kpiStyle);
    expect(sgc.filters).toBe(synerlink.filters);
    // D5 (E2E 2026-10-10): «Tareas documentales» se alineó con la vista de TAREAS de la pantalla
    // unificada (mismas columnas e indicadores de tareas). La única diferencia permitida es el
    // indicador «Solicitudes Pendientes», que no aplica a una bandeja que solo tiene tareas.
    // S14 (R21, decisión de Nicolás del 2026-10-13): en el SGC la columna «Asunto» se llama «Nombre del documento».
    expect(sgc.headers).toEqual(synerlink.headers.map((h) => (h === 'Asunto' ? 'Nombre del documento' : h)));
    // (El anillo «Avance de tareas» expone su porcentaje, que depende de los datos de cada bandeja.)
    const labels = (k: string[]) => k.filter((x) => !/^\d+%$/.test(x));
    expect(labels(sgc.kpis)).toEqual(labels(synerlink.kpis).filter((k) => k !== 'Solicitudes Pendientes'));
  });
});

test.describe('SGC documental · paridad visual del administrador de flujos con SynerLink', () => {
  /**
   * La vista interna de un flujo de Documentos es copia congelada de
   * «view-workflows» de SynerLink. Se compara la estructura y el estilo
   * calculado (tipografía, tarjetas, cajas de datos, tareas y botones), no
   * los datos. view-workflows lee el flujo elegido de sessionStorage (lo deja
   * la lista); como el usuario QA no tiene flujos generales asignados, se deja
   * ahí un flujo de solo lectura (el 110 de pruebas) y la página carga sus
   * tareas. Solo lee: no escribe nada de SynerLink general.
   */
  type FlowShape = {
    titleFont: string;
    headerCard: string;
    headerButton: string;
    sections: string[];
    sectionFont: string;
    sectionCards: string[];
    infoCard: string;
    taskCard: string;
    taskNumber: string;
    infoBox: string;
    infoLabel: string;
    backButton: string;
    editButton: string;
  };
  async function flowShape(page: Page): Promise<FlowShape> {
    return page.evaluate(() => {
      const cs = (el: Element | null | undefined, props: string[]) => {
        if (!el) return '';
        const s = getComputedStyle(el);
        return props.map((p) => `${p}:${s.getPropertyValue(p)}`).join(';');
      };
      const header = (document.querySelector('[data-testid="sgc-flujo-cabecera"]') ?? document.querySelector('.mantine-Card-root')) as HTMLElement;
      const h2 = [...document.querySelectorAll('h2')] as HTMLElement[];
      const cardOf = (title: string) => h2.find((h) => h.textContent?.trim() === title)?.closest('.mantine-Card-root');
      const activities = cardOf('Flujo de Actividades');
      const back = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Volver a Flujos de Trabajo'));
      // «Editar Flujo de Trabajo»: mismo texto, ícono, color y lugar (primer botón de la botonera inferior, junto a «Volver»).
      const edit = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Editar Flujo de Trabajo');
      const editIcon = edit?.querySelector('svg')?.getAttribute('class')?.split(/\s+/).find((c) => c.startsWith('tabler-icon-') && c !== 'tabler-icon') ?? '';
      return {
        titleFont: cs(document.querySelector('h1'), ['font-size', 'font-weight', 'line-height', 'display', 'gap']),
        headerCard: cs(header, ['border-radius', 'box-shadow', 'padding-top', 'padding-left', 'border-top-width']),
        headerButton: cs(header.querySelector('button'), ['height', 'font-size', 'font-weight', 'border-radius', 'padding-left']),
        sections: h2.slice(0, 3).map((h) => h.textContent?.trim() ?? ''),
        sectionFont: cs(h2[0], ['font-size', 'font-weight', 'line-height', 'color']),
        sectionCards: ['Categoría', 'Proceso', 'Flujo de Actividades'].map((t) => cs(cardOf(t), ['background-color', 'border-radius', 'padding-top', 'box-shadow'])),
        infoCard: cs(cardOf('Categoría')?.querySelector('.mantine-Card-root'), ['border-radius', 'padding-top', 'background-color', 'border-top-width']),
        taskCard: cs(activities?.querySelector('.mantine-Card-root'), ['border-radius', 'padding-top', 'box-shadow', 'border-top-color']),
        taskNumber: cs(activities?.querySelector('.rounded-full.w-12'), ['width', 'height', 'background-color', 'border-radius', 'color']),
        infoBox: cs(activities?.querySelector('.rounded-lg.p-3'), ['padding-top', 'border-radius', 'background-color']),
        infoLabel: cs(activities?.querySelector('.rounded-lg.p-3 .uppercase'), ['font-size', 'font-weight', 'text-transform', 'color']),
        backButton: cs(back, ['height', 'font-size', 'font-weight', 'border-radius', 'border-top-width']),
        editButton: edit
          ? [edit.textContent?.trim(), editIcon, edit.parentElement?.firstElementChild === edit && edit.parentElement?.contains(back ?? null) ? 'primero-junto-a-volver' : 'otro-lugar', cs(edit, ['background-color', 'color', 'height', 'font-size', 'font-weight', 'border-radius'])].join('|')
          : '',
      };
    });
  }

  test('[SGC-REQ-032] la vista interna de un flujo de Documentos se ve igual que «view-workflows» de SynerLink (tipografía, tarjetas, tablas de tareas y botones)', async ({ page }, testInfo) => {
    await page.goto('/process');
    await page.evaluate(() =>
      sessionStorage.setItem(
        'selectedRequest',
        JSON.stringify({ id: 110, id_category: 0, category: 'Categoría', process: 'Proceso', description: '', active: 1, id_status_process: 0, status_process: '', assigned_category: '', assigned_process_category: '—', company: 'Empresa', id_assigned_process_category: '' })
      )
    );
    await page.goto('/process/request-general/view-workflows?id=110&from=workflows');
    await expect(page.getByRole('heading', { level: 1, name: /Flujo de Trabajo #110/ })).toBeVisible({ timeout: 45_000 });
    await expect(page.locator('.rounded-full.w-12').first()).toBeVisible({ timeout: 45_000 });
    const synerlink = await flowShape(page);
    await testInfo.attach('synerlink-view-workflows.png', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

    await page.goto(`/process/sgc-documental/flujos?empresa=${OLP}`);
    await page.locator('[data-testid="sgc-flujo-fila"][data-code="DOC"]').click();
    await expect(page.getByTestId('sgc-titulo')).toContainText('Flujo de Trabajo #DOC', { timeout: 45_000 });
    await expect(page.getByTestId('sgc-flujo-tarea-numero').first()).toBeVisible();
    const sgc = await flowShape(page);
    await testInfo.attach('sgc-flujo-doc.png', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    await testInfo.attach('paridad-flujos.json', { body: JSON.stringify({ synerlink, sgc }, null, 2), contentType: 'application/json' });

    expect(sgc.sections).toEqual(['Categoría', 'Proceso', 'Flujo de Actividades']);
    expect(sgc.sections).toEqual(synerlink.sections);
    // 2026-10-01: «Editar Flujo de Trabajo» también se ve sobre la VIGENTE (DOC), igual que en SynerLink.
    expect(sgc.editButton).toContain('Editar Flujo de Trabajo|tabler-icon-ticket|primero-junto-a-volver');
    // 2026-12-17 (Nicolás Rivera): the SGC pages moved to the SynerLink Panel kit (Panel header, cards and pill
    // buttons), while «view-workflows» keeps the previous look. The parity is now the structure: the same sections,
    // task numbers, data boxes and the edit button (text, icon and place); the computed card and button styles differ
    // on purpose.
    expect(sgc.editButton.split('|').slice(0, 3)).toEqual(synerlink.editButton.split('|').slice(0, 3));
    for (const k of ['sectionFont', 'taskNumber', 'infoBox', 'infoLabel'] as const) {
      expect(sgc[k], k).toBe(synerlink[k]);
    }
  });
});
