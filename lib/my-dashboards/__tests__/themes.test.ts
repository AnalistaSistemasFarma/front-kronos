import { describe, expect, it } from 'vitest';
import { allowedThemes, checkTheme, DASHBOARD_THEMES, isThemeKey, THEME_KEYS, themeCssVars, themeOf } from '../themes';
import { savePage, setOwnedPageTheme, themeOptions, type MyDashboardsDeps } from '../service';
import * as mcp from '../../../mcp/src/tools/dashboardsPolicy';
import type { StoredPage } from '../db';
import type { AuditEvent } from '../resolve';
import type { Viewer } from '../types';

/** "Línea gráfica" (2026-12-10, conv 6 msg 1757): brand theme per page, limited to the owner's companies. */

const nicolas = ['FARMALOGICA S.A.', 'LABORATORIOS RYAN ', 'ONELATAMPHARMA', 'GSS', 'KELAB', 'UNIDOSSIS', 'MEDITRACK', 'ABAMIA'];
const neider = ['ONELATAMPHARMA'];

describe('theme validation', () => {
  it('the owner chooses only among the companies they belong to', () => {
    expect(allowedThemes(neider)).toEqual(['olp']);
    expect(allowedThemes(nicolas)).toEqual(['gss', 'olp', 'farmalogica', 'ryan', 'kelab', 'abamia', 'meditrack']);
    expect(allowedThemes([])).toEqual([]);
  });

  it('company names are compared trimmed and case-insensitive', () => {
    expect(allowedThemes(['  laboratorios ryan '])).toEqual(['ryan']);
    expect(allowedThemes(['ONELATAMONCO'])).toEqual(['olp']);
  });

  it('unknown key = 400, company of someone else = 403, empty = keep', () => {
    expect(checkTheme('pink', neider)).toMatchObject({ ok: false, status: 400 });
    expect(checkTheme('gss', neider)).toMatchObject({ ok: false, status: 403 });
    expect(checkTheme('olp', neider)).toEqual({ ok: true, theme: 'olp' });
    expect(checkTheme(undefined, neider)).toEqual({ ok: true, theme: null });
    expect(checkTheme('', neider)).toEqual({ ok: true, theme: null });
    expect(checkTheme({ key: 'olp' }, neider)).toMatchObject({ ok: false, status: 400 });
    expect(checkTheme('__proto__', nicolas)).toMatchObject({ ok: false, status: 400 });
  });

  it('stored values: unknown or null fall back to GSS', () => {
    expect(themeOf(null).key).toBe('gss');
    expect(themeOf('olp').key).toBe('olp');
    expect(themeOf('constructor').key).toBe('gss');
    expect(isThemeKey('toString')).toBe(false);
  });

  it('OLP uses the official colors, Arial and its logo; light and dark', () => {
    const olp = DASHBOARD_THEMES.olp;
    expect(olp.primary.light).toBe('#005ea8');
    expect(olp.secondary.light).toBe('#794ab8');
    expect(olp.officeFont).toBe('Arial');
    expect(themeCssVars(olp, false)['--dash-brand']).toBe('#005ea8');
    expect(themeCssVars(olp, true)['--dash-brand']).toBe('#5cc1ee');
    expect(themeCssVars(olp, false)['--dash-font']).toContain('Arial');
    expect(olp.logo?.light).toMatch(/^\/brands\/olp\//);
  });

  it('GSS uses the corporate logo (not the SynerLink product logo) in light and dark', () => {
    const gss = DASHBOARD_THEMES.gss;
    expect(gss.logo).toEqual({ light: '/brands/gss/logo-gss.png', dark: '/brands/gss/logo-gss.png' });
  });

  it('every theme has 8-color palettes for both schemes; non-official ones are flagged', () => {
    for (const k of THEME_KEYS) {
      const t = DASHBOARD_THEMES[k];
      expect(t.palette.light.length).toBeGreaterThanOrEqual(6);
      expect(t.palette.dark.length).toBe(t.palette.light.length);
      for (const c of [...t.palette.light, ...t.palette.dark, t.primary.light, t.primary.dark]) expect(c).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(THEME_KEYS.filter((k) => !DASHBOARD_THEMES[k].official)).toEqual(['farmalogica', 'ryan', 'kelab', 'abamia', 'meditrack']);
  });

  it('the MCP mirror grants the same themes', () => {
    expect(mcp.THEME_KEYS).toEqual(THEME_KEYS);
    for (const companies of [nicolas, neider, [], ['GSS'], ['KELAB', 'ABAMIA']]) {
      expect(mcp.allowedThemeKeys(companies)).toEqual(allowedThemes(companies));
      for (const k of [...THEME_KEYS, 'pink']) expect(mcp.checkThemeKey(k, companies).ok).toBe(checkTheme(k, companies).ok);
    }
  });
});

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

const owner: Viewer = { userId: 'u-neider', email: 'neider@onelatampharma.com', role: 'user', companyIds: [3] };
const other: Viewer = { userId: 'u-x', email: 'x@gsslatam.com', role: 'user', companyIds: [8] };

function deps() {
  const events: AuditEvent[] = [];
  const themes: Array<[number, string]> = [];
  const page = { id: 2, title: 'Ventas', ownerUserId: 'u-neider', status: 'active', authorAgentCode: null, spec: '', version: 1, updatedAt: '', theme: null } as StoredPage;
  const d = {
    hasMenuAccess: async () => true,
    getPage: async (id: number) => (id === 2 ? page : null),
    ownerCompanyNames: async (userId: string) => (userId === 'u-neider' ? neider : ['GSS']),
    setPageTheme: async (id: number, t: string) => void themes.push([id, t]),
    logEvent: async (e: AuditEvent) => void events.push(e),
    countRecentEvents: async () => 0,
  } as unknown as MyDashboardsDeps;
  return { d, events, themes };
}

describe('theme service', () => {
  it('the owner sets a theme of their company; it is audited', async () => {
    const { d, events, themes } = deps();
    await expect(setOwnedPageTheme(d, owner, 2, 'olp')).resolves.toBe('olp');
    expect(themes).toEqual([[2, 'olp']]);
    expect(events[0]).toMatchObject({ event: 'save', detail: 'theme gss -> olp' });
  });

  it('a company the owner is not in is refused (403) and audited as denied', async () => {
    const { d, events, themes } = deps();
    await expect(setOwnedPageTheme(d, owner, 2, 'gss')).rejects.toMatchObject({ status: 403 });
    expect(themes).toEqual([]);
    expect(events[0]).toMatchObject({ event: 'denied' });
  });

  it('only the owner changes the theme', async () => {
    const { d } = deps();
    await expect(setOwnedPageTheme(d, other, 2, 'gss')).rejects.toMatchObject({ status: 403 });
  });

  it('options are the owner companies', async () => {
    const { d } = deps();
    await expect(themeOptions(d, owner)).resolves.toEqual(['olp']);
  });

  it('saving a definition with a foreign theme fails before anything is written', async () => {
    const { d } = deps();
    await expect(savePage(d, owner, { pageId: 2, title: 'Ventas', spec: 'root = Stack([])', agentCode: 'horus', theme: 'ryan' })).rejects.toMatchObject({ status: 403 });
  });
});
