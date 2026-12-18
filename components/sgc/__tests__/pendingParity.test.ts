import fs from 'node:fs';
import path from 'node:path';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';

/**
 * PARITY of the «Mis pendientes del SGC» counters (Sprint 9). Since 2026-12-17 the SGC entry page is on the SynerLink
 * Panel kit (same standard as the biomedical module): the counters are the stat tiles of the request lists
 * (components/request-general/list, StatFilterTile). The SGC cannot import those modules (SGC-REQ-001), so it keeps a
 * copy; this test checks that the copied CSS rules are identical and that the tile keeps its link, label and value.
 */

// CSS modules are not processed in the Node test run: each class resolves to its own name.
vi.mock('../../ui/panel/panel.module.css', () => ({ default: new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? key : undefined) }) }));
vi.mock('../panel/sgcPanel.module.css', () => ({ default: new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? key : undefined) }) }));

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** Body of the first top-level rule whose selector is exactly `selector` (whitespace-normalized). */
function ruleBody(css: string, selector: string): string {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    if (m[1].trim() === selector) return m[2].replace(/\s+/g, ' ').trim();
  }
  return '';
}

const SELECTORS = ['.statTile', '.statTile:hover', '.statTile:focus-visible', '.statTileActive', '.statIcon', '.statLabel', '.statValue', '.statGrid', '.toneViolet', '.crumbs', '.titleRow', '.titleIcon', '.subtitle'];

const render = (el: ReactElement) => renderToStaticMarkup(createElement(MantineProvider, null, el));

describe('SGC · parity of «Mis pendientes» with the SynerLink request-list tiles', () => {
  it('[SGC-REQ-120] the SGC stat tile and page header use the same CSS rules as the request-list pieces', () => {
    const synerlink = read('components/request-general/list/requestList.module.css');
    const sgc = read('components/sgc/panel/sgcPanel.module.css');
    for (const selector of SELECTORS) {
      const expected = ruleBody(synerlink, selector);
      expect(expected, `${selector} in requestList.module.css`).not.toBe('');
      expect(ruleBody(sgc, selector), selector).toBe(expected);
    }
  });

  it('[SGC-REQ-120] each pending counter is a link tile with icon, label and value', async () => {
    const { SgcPendingBoardView } = await import('../SgcPendingBoard');
    const { SGC_PENDING_GROUPS } = await import('../../../lib/sgc/pendings');
    // Group keys are the legacy pending contract (lib/sgc/pendings); values in group order, plus the total.
    const values = [1, 0, 2, 0, 0];
    const counts = { ...Object.fromEntries(SGC_PENDING_GROUPS.map((g, i) => [g, values[i]])), total: 3 } as never;
    const html = render(
      createElement(SgcPendingBoardView, {
        data: { counts, items: [{ group: 'tareas', idTask: 921, idRequest: 923, subject: 'S', task: 'Elaboración', createdAt: '2026-12-17' }] },
        idCompany: 3,
        groups: ['tareas', 'lecturas', 'autorizaciones', 'capacitaciones'],
      })
    );
    expect(html).toContain('data-testid="sgc-mis-pendientes"');
    expect(html).toContain('Mis pendientes del SGC');
    expect(html).toMatch(/data-testid="sgc-mis-pendientes-total"[^>]*>3 pendiente\(s\)/);
    for (const [group, label, value] of [
      ['tareas', 'Tareas documentales', 1],
      ['lecturas', 'Lecturas obligatorias', 0],
      ['autorizaciones', 'Autorizaciones', 2],
      ['capacitaciones', 'Capacitaciones y evaluaciones', 0],
    ] as const) {
      const tile = html.match(new RegExp(`<a [^>]*data-testid="sgc-pendientes-${group}"[^>]*>([\\s\\S]*?)</a>`));
      expect(tile, group).not.toBeNull();
      expect(tile![1]).toContain(label);
      expect(tile![1]).toContain(`>${value}<`);
      expect(tile![1]).toContain('<svg');
    }
    expect(html).toContain('href="/process/sgc-documental/tareas/921?empresa=3"');
    expect(html).toContain('>#923 Elaboración</a>');
  });
});
