import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Regression (2026-12-17, production): with several agents in the usage meter the right side of the
// page header grew wider than the header, the breadcrumb shrank to zero and «Procesos» was painted
// under the «Ocultar menú» pill. jsdom does no layout, so these checks pin the CSS contract.
const dir = path.resolve(__dirname, '..');
const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');
const css = read('proyectos.module.css');
const rule = (selector: string) => {
  const match = css.match(new RegExp(`(^|\\n)${selector.replace('.', '\\.')} \\{([^}]*)\\}`));
  return match ? match[2] : '';
};

describe('page header: the breadcrumb and the right-side controls never overlap', () => {
  it('the breadcrumb clips its content and keeps a minimum width on desktop', () => {
    expect(rule('.headerCrumbs')).toMatch(/overflow:\s*hidden/);
    expect(rule('.headerCrumbs')).toMatch(/min-width:\s*0/);
    expect(css).toMatch(/@media \(min-width: 62em\) \{\s*\.headerCrumbs \{\s*min-width: min\(16rem, 40%\);/);
  });

  it('the right side can shrink and never grows past the header', () => {
    const right = rule('.headerRight');
    expect(right).toMatch(/flex:\s*0 1 auto/);
    expect(right).toMatch(/min-width:\s*0/);
    expect(right).toMatch(/max-width:\s*100%/);
    expect(rule('.headerActions')).toMatch(/min-width:\s*0/);
  });

  it('the usage meter scrolls sideways inside the header instead of pushing the breadcrumb', () => {
    expect(rule('.headerMeter')).toMatch(/overflow-x:\s*auto/);
    expect(rule('.headerMeter')).toMatch(/min-width:\s*0/);
  });

  it('Encabezado wraps the right side and uses the clipping breadcrumb', () => {
    const ui = read('ui.tsx');
    const header = ui.slice(ui.indexOf('export function Encabezado'), ui.indexOf('export type Aviso'));
    expect(header).toContain('className={css.headerCrumbs}');
    expect(header).toContain('<div className={css.headerRight}>{derecha}</div>');
  });

  it('the project page keeps the sidebar toggle whole and lets only the meter shrink', () => {
    const page = read('ProyectoPage.tsx');
    const desktop = page.slice(page.indexOf('<Encabezado\n'), page.indexOf('{aviso && <AvisoArriba'));
    expect(desktop).toContain("className={css.headerActions}");
    expect(desktop).not.toMatch(/<Group gap='xs' wrap='nowrap' style=\{\{ flexShrink: 0 \}\}>/);
    expect(desktop).toMatch(/data-testid='proyecto-toggle-sidebar'\s+style=\{\{ flexShrink: 0 \}\}/);
    expect(desktop).toContain('<div className={css.headerMeter}>');
  });
});
