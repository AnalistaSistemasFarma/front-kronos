import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, createRef, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';
// The CSS module is not processed in Node: each class is worth its own name.
vi.mock('../cronograma/cronograma.module.css', () => ({ default: new Proxy({}, { get: (_t, k) => String(k) }) }));
import { FullscreenButton, TimelineFrame } from '../cronograma/TimelineFullscreen';

/*
 * "Pantalla completa" of the project timelines (2026-12-10): the toggle button, the frame in its
 * three states (normal, native full screen, overlay), and both timelines wired to it.
 */
const render = (el: ReactElement) => renderToStaticMarkup(createElement(MantineProvider, null, el));
const noop = async () => {};
const state = (mode: 'native' | 'overlay' | null) => ({ ref: createRef<HTMLDivElement>(), mode, active: mode !== null, exit: noop, toggle: noop });

describe('FullscreenButton', () => {
  it('says "Pantalla completa" when off and "Salir de pantalla completa" when on', () => {
    const off = render(createElement(FullscreenButton, { fs: state(null), testId: 'fs' }));
    expect(off).toContain('Pantalla completa');
    expect(off).toContain('aria-pressed="false"');
    const on = render(createElement(FullscreenButton, { fs: state('native'), testId: 'fs' }));
    expect(on).toContain('Salir de pantalla completa');
    expect(on).toContain('aria-pressed="true"');
  });

  it('compact (phone): an icon button with an accessible name', () => {
    const html = render(createElement(FullscreenButton, { fs: state(null), compact: true, testId: 'fs' }));
    expect(html).toContain('aria-label="Pantalla completa"');
    expect(html).toContain('data-testid="fs"');
  });
});

type FrameProps = Parameters<typeof TimelineFrame>[0];
// Children go as createElement's third argument (react/no-children-prop).
const frame = (props: Omit<FrameProps, 'children'>, child: FrameProps['children']) =>
  createElement(TimelineFrame, props as FrameProps, child);

describe('TimelineFrame', () => {
  it('normal: no header, no full-screen attribute, children inside', () => {
    const html = render(frame({ fs: state(null), title: 'Cronograma', testId: 'marco' }, createElement('p', null, 'chart')));
    expect(html).toContain('class="fullscreenFrame"');
    expect(html).not.toContain('data-fullscreen');
    expect(html).not.toContain('marco-salir');
    expect(html).toContain('<p>chart</p>');
  });

  it('native: header with the title and "Salir (Esc)"', () => {
    const html = render(frame({ fs: state('native'), title: 'Cronograma · Alfa', testId: 'marco' }, 'x'));
    expect(html).toContain('data-fullscreen="native"');
    expect(html).toContain('Cronograma · Alfa');
    expect(html).toContain('Salir (Esc)');
    expect(html).toContain('aria-label="Cronograma · Alfa (pantalla completa)"');
  });

  it('overlay (iPhone): the fixed layer with a close button', () => {
    const html = render(frame({ fs: state('overlay'), title: 'Cronograma', testId: 'marco' }, 'x'));
    expect(html).toContain('data-fullscreen="overlay"');
    expect(html).toContain('data-testid="marco-salir"');
    expect(html).not.toContain('(Esc)');
  });

  it('CSS: overlay is fixed at 100dvh, the chart scrolls inside with a sticky header row', () => {
    const css = readFileSync(path.join(__dirname, '../cronograma/cronograma.module.css'), 'utf8');
    expect(css).toMatch(/\.fullscreenFrame\[data-fullscreen='overlay'\] \{[^}]*position: fixed;[^}]*height: 100dvh;/);
    expect(css).toMatch(/\.fullscreenFrame\[data-fullscreen\] \.gantt \{[^}]*overflow: auto;/);
    expect(css).toMatch(/\.fullscreenFrame\[data-fullscreen\] \.headerRow \{[^}]*position: sticky;[^}]*top: 0;/);
  });

  it('both timelines use it: the project schedule and the portfolio', () => {
    const read = (f: string) => readFileSync(path.join(__dirname, '..', f), 'utf8');
    const section = read('cronograma/SeccionCronograma.tsx');
    expect(section).toContain("testId='cronograma-pantalla-completa'");
    expect(section).toContain('<ScheduleExportButton');
    const page = read('ProyectosPage.tsx');
    expect(page).toContain("testId='portafolio-pantalla-completa'");
    for (const f of ['cronograma/Gantt.tsx', 'portfolio/PortfolioGantt.tsx']) expect(read(f)).toContain('css.headerRow');
  });
});
