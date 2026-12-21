import fs from 'node:fs';
import path from 'node:path';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';
import type { SgcCompanyAccess } from '../../../lib/sgc/permissions';

/**
 * SGC-REQ-187: «Nuevo documento» in the SGC entry page header. Visible only with document management or Quality
 * (the same rule the server applies in createRequest); it opens the new document request form of the company.
 */

// CSS modules are not processed in the Node test run: each class resolves to its own name.
vi.mock('../../ui/panel/panel.module.css', () => ({ default: new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? key : undefined) }) }));
vi.mock('../panel/sgcPanel.module.css', () => ({ default: new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? key : undefined) }) }));

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const render = (el: ReactElement) => renderToStaticMarkup(createElement(MantineProvider, null, el));

const access = (flags: Partial<SgcCompanyAccess>): SgcCompanyAccess => ({
  idCompany: 3,
  companyName: 'One Latam Pharma',
  canRead: true,
  canManage: false,
  canQuality: false,
  canAdminFlows: false,
  ...flags,
});

describe('[SGC-REQ-187] «Nuevo documento» on the SGC entry page', () => {
  it('shows the button with document management or Quality, linked to the new request form of the company', async () => {
    const { default: SgcNewDocumentButton } = await import('../SgcNewDocumentButton');
    for (const flags of [{ canManage: true }, { canQuality: true }]) {
      const html = render(createElement(SgcNewDocumentButton, { company: access(flags) }));
      expect(html).toContain('data-testid="sgc-nuevo-documento"');
      expect(html).toContain('Nuevo documento');
      expect(html).toContain('href="/process/sgc-documental/solicitudes/nueva?empresa=3"');
      expect(html).toContain('primaryAction');
    }
  });

  it('hides the button for read-only people and for the flow admin without document management', async () => {
    const { default: SgcNewDocumentButton } = await import('../SgcNewDocumentButton');
    expect(render(createElement(SgcNewDocumentButton, { company: access({}) }))).not.toContain('sgc-nuevo-documento');
    expect(render(createElement(SgcNewDocumentButton, { company: access({ canAdminFlows: true }) }))).not.toContain('sgc-nuevo-documento');
  });

  it('the entry page, the request list, the form and the server share one permission rule', () => {
    const rule = 'canCreateDocumentRequest(';
    expect(read('app/(hub)/process/sgc-documental/page.tsx')).toContain(rule);
    expect(read('app/(hub)/process/sgc-documental/solicitudes/page.tsx')).toContain(rule);
    expect(read('app/(hub)/process/sgc-documental/solicitudes/nueva/page.tsx')).toContain(rule);
    expect(read('lib/sgc/db/requests.ts')).toContain('if (!canCreateDocumentRequest(access)) throw new SgcError(');
  });

  it('the form sends through the existing API helper and keeps the test ids of the e2e flows', () => {
    const form = read('app/(hub)/process/sgc-documental/solicitudes/nueva/page.tsx');
    expect(form).toContain('submitNewRequest(sgcSend, id, state, rules)');
    for (const id of ['sgc-nueva-tipo', 'sgc-nueva-proceso', 'sgc-nueva-tipo-documental', 'sgc-nueva-padre', 'sgc-nueva-documento', 'sgc-nueva-capacitacion', 'sgc-nueva-asunto', 'sgc-nueva-justificacion', 'sgc-nueva-crear', 'sgc-nueva-error', 'sgc-nueva-modelo-v7', 'sgc-nueva-tipo-padre']) {
      expect(form, id).toContain(`data-testid='${id}'`);
    }
    // iOS: fields at 16 px (Mantine size md) so focusing them does not zoom the page.
    expect(form).not.toMatch(/size='(xs|sm)'/);
  });
});
