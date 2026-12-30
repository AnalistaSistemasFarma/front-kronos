import { expect, test } from '@playwright/test';
import { REMOTO, SECRET, sesion } from '../chat/chat-simulado';
import { openDetail, REQUEST_ID, shotDetail } from './detail-mock';

/** Who asked sees who may authorize, although the authorization belongs to a group and not to one person. */
test.skip(!SECRET || REMOTO, 'Needs the local NEXTAUTH_SECRET to sign the session');

for (const [name, viewport] of [['phone', { width: 390, height: 844 }], ['computer', { width: 1440, height: 900 }]] as const) {
  test(`the requester sees who authorizes (${name})`, async ({ page, context, baseURL }) => {
    await page.setViewportSize(viewport);
    await sesion(context, baseURL!);
    await openDetail(page, 'request', { kind: 'payment', subject: 'Reembolso de viaje' });
    const step = (key: string, stepName: string, status: string, authorizers: string[] | null) => ({ key, name: stepName, status, assignees: [], doneCount: 0, totalCount: status === 'current' ? 1 : 0, sequential: true, started: false, authorizers });
    const steps = [step('a', 'Autorización', 'current', ['Lina Prado', 'Óscar Mena']), step('b', 'Liquidación de Impuestos', 'pending', null)];
    await page.route(/\/flow-progress/, (r) => r.fulfill({ json: { flows: { [REQUEST_ID]: { steps, total: 2, done: 0, percent: 0, currentIndex: 1, currentName: 'Autorización', currentStarted: false } } } }));
    await page.reload();
    if (name === 'phone') await expect(page.getByTestId('detail-position')).toContainText('Autoriza Lina Prado o Óscar Mena');
    else {
      await page.getByRole('button', { name: /Ver (todos los pasos|lista)/ }).click();
      await expect(page.getByText('Puede autorizar Lina Prado o Óscar Mena').filter({ visible: true }).first()).toBeVisible();
    }
    await expect(page.getByText('Sin responsable')).toHaveCount(0);
    await shotDetail(page, `authorizers-${name}`);
  });
}
