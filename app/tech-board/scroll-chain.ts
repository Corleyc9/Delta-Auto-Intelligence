// The schedule grid is a fixed-height box that also pans sideways. On Mac Chrome and Safari a
// vertical wheel (trackpad or mouse) latches onto that box: it scrolls the grid, then stops at
// the top or bottom instead of continuing down the page. A grid that only overflows sideways
// swallows the wheel completely. This hands the leftover vertical wheel to the page.

const EDGE = 1;

type Box = {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  overflowY?: string;
};

export type WheelPlan =
  | { kind: "native" }
  | { kind: "board"; deltaX: number; deltaY: number }
  | { kind: "page"; deltaX: number; deltaY: number };

function toPixels(delta: number, mode: number, lineHeight: number, pageHeight: number) {
  if (mode === 1) return delta * lineHeight;
  if (mode === 2) return delta * pageHeight;
  return delta;
}

function isScrollableY(box: Box) {
  if (box.overflowY && box.overflowY !== "auto" && box.overflowY !== "scroll" && box.overflowY !== "overlay") return false;
  return box.scrollHeight - box.clientHeight > EDGE;
}

function canScrollY(box: Box, deltaY: number) {
  if (deltaY === 0 || !isScrollableY(box)) return false;
  if (deltaY < 0) return box.scrollTop > EDGE;
  return box.scrollTop + box.clientHeight < box.scrollHeight - EDGE;
}

/** Decide who should consume one wheel tick over the schedule. Pure: no DOM, so it can be tested. */
export function planScheduleWheel(input: {
  shiftKey: boolean;
  ctrlKey: boolean;
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  nested: Box[];
  board: { scrollTop: number; clientHeight: number; scrollHeight: number };
  lineHeight?: number;
  pageHeight?: number;
}): WheelPlan {
  // Shift-wheel and a mostly sideways flick pan the days. Pinch-zoom (ctrl) stays with the browser.
  if (input.ctrlKey || input.shiftKey || Math.abs(input.deltaX) > Math.abs(input.deltaY)) return { kind: "native" };
  if (input.deltaX === 0 && input.deltaY === 0) return { kind: "native" };
  const lineHeight = input.lineHeight ?? 16;
  const pageHeight = input.pageHeight ?? 800;
  const deltaX = toPixels(input.deltaX, input.deltaMode, lineHeight, pageHeight);
  const deltaY = toPixels(input.deltaY, input.deltaMode, lineHeight, pageHeight);
  if (deltaY === 0) return { kind: "native" };
  const blocker = input.nested.find((box) => isScrollableY(box));
  if (blocker && canScrollY(blocker, deltaY)) return { kind: "native" };
  if (canScrollY(input.board, deltaY)) {
    // A nested row (the 6–7 AM pile) is already at its edge. The browser will not pass the
    // wheel on, so move the schedule ourselves. Otherwise let the schedule scroll natively.
    return blocker ? { kind: "board", deltaX, deltaY } : { kind: "native" };
  }
  return { kind: "page", deltaX, deltaY };
}

function readBox(el: HTMLElement): Box {
  return {
    overflowY: getComputedStyle(el).overflowY,
    scrollTop: el.scrollTop,
    clientHeight: el.clientHeight,
    scrollHeight: el.scrollHeight,
  };
}

function scrollPageBy(board: HTMLElement, deltaY: number) {
  let node = board.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    if (canScrollY(readBox(node), deltaY)) {
      node.scrollTop += deltaY;
      return;
    }
    node = node.parentElement;
  }
  const root = document.scrollingElement;
  if (root) root.scrollTop += deltaY;
  else window.scrollBy(0, deltaY);
}

/** Attach-point for the schedule box. Listener must be { passive: false } so preventDefault works. */
export function handleScheduleWheel(board: HTMLElement, event: WheelEvent) {
  const nested: Box[] = [];
  let node: Node | null = event.target instanceof Node ? event.target : null;
  while (node && node !== board && node !== document.body && node !== document.documentElement) {
    if (node instanceof HTMLElement) {
      const box = readBox(node);
      if (isScrollableY(box)) {
        nested.push(box);
        break;
      }
    }
    node = node.parentNode;
  }
  const fontSize = Number.parseFloat(getComputedStyle(board).fontSize);
  const plan = planScheduleWheel({
    shiftKey: event.shiftKey,
    ctrlKey: event.ctrlKey,
    deltaX: event.deltaX,
    deltaY: event.deltaY,
    deltaMode: event.deltaMode,
    nested,
    board: { scrollTop: board.scrollTop, clientHeight: board.clientHeight, scrollHeight: board.scrollHeight },
    lineHeight: Number.isFinite(fontSize) ? fontSize : 16,
    pageHeight: window.innerHeight || 800,
  });
  if (plan.kind === "native" || !event.cancelable) return;
  event.preventDefault();
  if (plan.deltaX) board.scrollLeft += plan.deltaX;
  if (plan.kind === "board") {
    board.scrollTop += plan.deltaY;
    return;
  }
  scrollPageBy(board, plan.deltaY);
}
