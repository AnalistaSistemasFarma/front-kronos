import type { Page } from '@playwright/test';

/**
 * Layout problems on a phone inside the visible elements that match `roots`: anything drawn past
 * the sides of the screen, boxes that scroll sideways, cut button texts, fields that zoom on iOS
 * (under 16px) and touch targets under 44px. An empty list means the screen fits.
 */
export async function layoutProblems(page: Page, roots: string[], { targets = true } = {}): Promise<string[]> {
  // Entrance animations move things for a moment.
  await page.waitForTimeout(350);
  return page.evaluate(
    ({ selector, targets }) => {
      const found: string[] = [];
      const width = document.documentElement.clientWidth;
      const name = (el: Element) => `${el.tagName.toLowerCase()}.${String(el.getAttribute('class') ?? '').slice(0, 60)} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40)}"`;
      const visible = (el: Element) => {
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && el.checkVisibility({ visibilityProperty: true });
      };
      if (document.documentElement.scrollWidth > width) found.push(`the page scrolls sideways: ${document.documentElement.scrollWidth}`);
      const all = [...document.querySelectorAll(selector)].filter(visible);
      if (!all.length) found.push(`nothing to measure in ${selector}`);
      for (const root of all) {
        for (const el of [root, ...root.querySelectorAll('*')].filter(visible)) {
          const box = el.getBoundingClientRect();
          // The row of settings sections scrolls sideways on purpose; the avatar canvas crops its drawing.
          const row = el.closest('nav')?.querySelector(':scope > [class*="navList"]');
          const cropped = Boolean((row && row !== el && row.contains(el)) || el.parentElement?.closest('[data-testid="avatar-canvas"], svg'));
          if (!cropped && (box.right > width + 0.5 || box.left < -0.5)) found.push(`outside ${Math.round(box.left)}..${Math.round(box.right)} of ${width}: ${name(el)}`);
          const style = getComputedStyle(el);
          if (el !== row && /auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1) found.push(`scrolls sideways: ${name(el)}`);
          if (el.matches('.mantine-Button-label, .mantine-SegmentedControl-label') && el.scrollWidth > el.clientWidth + 1) found.push(`cut text: ${name(el)}`);
          if (el.matches('input:not([type="checkbox"], [type="radio"], [type="file"], [type="hidden"]), textarea') && parseFloat(style.fontSize) < 16) found.push(`font under 16px: ${name(el)}`);
          const target = 'button:not([tabindex="-1"]), a[href], [role="menuitem"], .mantine-SegmentedControl-label, .mantine-Switch-body, .mantine-Checkbox-body, .mantine-Input-input';
          if (targets && el.matches(target) && (box.height < 43.5 || box.width < 43.5)) found.push(`small touch target ${Math.round(box.width)}x${Math.round(box.height)}: ${name(el)}`);
        }
      }
      return found;
    },
    { selector: roots.join(', '), targets }
  );
}

/** With `next dev` the error badge covers the bottom left corner and takes the taps. */
export const hideDevOverlay = (page: Page) =>
  page.addInitScript(() => {
    const style = document.createElement('style');
    style.textContent = 'nextjs-portal { display: none }';
    document.addEventListener('DOMContentLoaded', () => document.head.append(style));
  });
