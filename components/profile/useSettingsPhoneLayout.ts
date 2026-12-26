'use client';

import { useEffect, type RefObject } from 'react';

/** Space at each end of the section row that the active section keeps from the edge. */
const ROW_MARGIN_PX = 48;

/**
 * Section row on phones: brings the active section into view and marks (data-more-start /
 * data-more-end) the sides that hide more sections, so the CSS can fade them. On desktop the
 * list is vertical, never overflows sideways, and nothing changes.
 */
export function useSectionRow(listRef: RefObject<HTMLElement | null>, active: string, itemsKey: string) {
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const mark = () => {
      const hidden = list.scrollWidth - list.clientWidth;
      list.toggleAttribute('data-more-start', list.scrollLeft > 1);
      list.toggleAttribute('data-more-end', hidden - list.scrollLeft > 1);
    };
    mark();
    list.addEventListener('scroll', mark, { passive: true });
    const observer = new ResizeObserver(mark);
    observer.observe(list);
    return () => {
      list.removeEventListener('scroll', mark);
      observer.disconnect();
    };
  }, [listRef, itemsKey]);

  useEffect(() => {
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>('[data-active="true"]');
    if (!list || !item || list.scrollWidth <= list.clientWidth) return;
    // Not scrollIntoView(): it would also scroll the window and the modal.
    const box = list.getBoundingClientRect();
    const itemBox = item.getBoundingClientRect();
    if (itemBox.left < box.left + ROW_MARGIN_PX) list.scrollLeft += itemBox.left - box.left - ROW_MARGIN_PX;
    else if (itemBox.right > box.right - ROW_MARGIN_PX) list.scrollLeft += itemBox.right - box.right + ROW_MARGIN_PX;
  }, [listRef, active, itemsKey]);
}

/**
 * Publishes in `--settings-keyboard` how much of the scroll area the on-screen keyboard covers.
 * iOS does not shrink the layout (nor `dvh`) when the keyboard opens, so without this extra
 * bottom space the save button of a form stays behind the keyboard with no way to reach it.
 */
export function useKeyboardSpace(contentRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const viewport = window.visualViewport;
    const content = contentRef.current;
    if (!viewport || !content) return;
    const update = () => {
      // Pinch zoom also shrinks the visual viewport: that is not the keyboard.
      if (Math.abs(viewport.scale - 1) > 0.05) return;
      const covered = content.getBoundingClientRect().bottom - (viewport.offsetTop + viewport.height);
      const editing = document.activeElement?.matches('input, textarea, select, [contenteditable="true"]') ?? false;
      content.style.setProperty('--settings-keyboard', `${editing ? Math.max(0, Math.round(covered)) : 0}px`);
    };
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, [contentRef]);
}
