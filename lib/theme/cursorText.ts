/**
 * Text cursor over real text (2026-12-30). `cursor: auto` shows the text cursor over letters and the arrow beside them,
 * but an image has no `auto`: with a drawing on, this looks at what is under the mouse and marks that element with
 * `data-cursor-text`. It reads one point, at most once per frame, and writes only when the answer changes.
 */
const cursorOf = (element: Element | null) => (element ? getComputedStyle(element).cursor : '');

/** Whether the point is on a letter of a text that belongs to the element and that can be selected. */
export function isOnText(element: Element, x: number, y: number): boolean {
  const style = getComputedStyle(element);
  if ((style.userSelect || style.webkitUserSelect) === 'none') return false;
  let node: Node | null | undefined;
  let offset = 0;
  if (document.caretPositionFromPoint) {
    const caret = document.caretPositionFromPoint(x, y);
    node = caret?.offsetNode;
    offset = caret?.offset ?? 0;
  } else {
    // Safari before 26.
    const caret = document.caretRangeFromPoint?.(x, y);
    node = caret?.startContainer;
    offset = caret?.startOffset ?? 0;
  }
  if (!(node instanceof Text) || node.parentElement !== element) return false;
  // The caret goes to the nearest letter, even from far away: only the letters beside it count.
  const letters = document.createRange();
  letters.setStart(node, Math.max(0, offset - 1));
  letters.setEnd(node, Math.min(node.length, offset + 1));
  return [...letters.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
}

/** An editor watches its own content: what is inside is marked from the parent of the editor. */
function markable(element: Element): Element | null {
  let place: Element | null = element;
  for (let editor = element.closest('[contenteditable]'); editor; editor = place?.closest('[contenteditable]') ?? null) place = editor.parentElement;
  return place;
}

export function textCursor(signal: AbortSignal) {
  let under: Element | null = null;
  let marked: Element | null = null;
  let point: { x: number; y: number } | null = null;
  let frame = 0;
  /** A selection that started on text keeps the text cursor until the button goes up. */
  let selecting = false;

  const mark = (next: Element | null) => {
    if (marked === next) return;
    marked?.removeAttribute('data-cursor-text');
    marked = next;
    marked?.setAttribute('data-cursor-text', '');
  };
  const isAuto = (element: Element) =>
    marked ? cursorOf(element).endsWith('text') && cursorOf(marked.parentElement).endsWith('auto') : cursorOf(element).endsWith('auto');

  const look = () => {
    frame = 0;
    const element = point && document.elementFromPoint(point.x, point.y);
    if (element !== under) mark(null);
    under = element;
    if (!point || !element) return;
    mark(isAuto(element) && (selecting || isOnText(element, point.x, point.y)) ? markable(element) : null);
  };

  const options = { capture: true, passive: true, signal };
  document.addEventListener(
    'pointermove',
    (event) => {
      if (event.pointerType === 'touch') return;
      point = { x: event.clientX, y: event.clientY };
      if (!(event.buttons & 1)) selecting = false;
      frame ||= requestAnimationFrame(look);
    },
    options,
  );
  document.addEventListener('pointerdown', (event) => void (selecting = event.button === 0 && marked !== null), options);
  document.addEventListener('pointerup', () => void (selecting = false), options);
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    mark(null);
  });
  // Also called without a movement: the page can scroll or change under a mouse that is still.
  return look;
}
