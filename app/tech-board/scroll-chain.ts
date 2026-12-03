// The schedule grid is a fixed-height box that also pans sideways. A vertical wheel over it
// scrolls that box. If the tick still fits partly inside the box, the browser scrolls those
// leftover pixels and then drops the rest: the page does not move, and a trackpad gesture
// stays latched to the box, so scrolling stops dead at the top or at 5 PM.
// Vertical ticks are applied here instead. The schedule (and the 6–7 AM row inside it) takes
// what it still has room for, and the same tick's remainder moves the page. Shift-wheel,
// pinch-zoom, and a mostly sideways flick stay with the browser so horizontal pan still works.

const EDGE = 1;

type Box = {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  overflowY?: string;
};

export type WheelPlan =
  | { kind: "native" }
  | { kind: "chain"; deltaX: number; nested: number; board: number; page: number };

function toPixels(delta: number, mode: number, lineHeight: number, pageHeight: number) {
  if (mode === 1) return delta * lineHeight;
  if (mode === 2) return delta * pageHeight;
  return delta;
}

function isScrollableY(box: Box) {
  if (box.overflowY && box.overflowY !== "auto" && box.overflowY !== "scroll" && box.overflowY !== "overlay") return false;
  return box.scrollHeight - box.clientHeight > EDGE;
}

/** Pixels this box can still move in the direction of deltaY. */
function roomY(box: Box, deltaY: number) {
  if (deltaY === 0 || !isScrollableY(box)) return 0;
  if (deltaY < 0) return Math.max(0, box.scrollTop);
  return Math.max(0, box.scrollHeight - box.clientHeight - box.scrollTop);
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
  const sign = Math.sign(deltaY);
  let left = Math.abs(deltaY);
  const nestedBox = input.nested.find((box) => isScrollableY(box));
  const nestedTake = Math.min(left, nestedBox ? roomY(nestedBox, deltaY) : 0);
  left -= nestedTake;
  const boardTake = Math.min(left, roomY(input.board, deltaY));
  left -= boardTake;
  const signed = (amount: number) => (sign * amount) || 0;
  return { kind: "chain", deltaX, nested: signed(nestedTake), board: signed(boardTake), page: signed(left) };
}

function readBox(el: HTMLElement): Box {
  return {
    overflowY: getComputedStyle(el).overflowY,
    scrollTop: el.scrollTop,
    clientHeight: el.clientHeight,
    scrollHeight: el.scrollHeight,
  };
}

function canScrollY(box: Box, deltaY: number) {
  return roomY(box, deltaY) > EDGE;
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

function nestedScroller(board: HTMLElement, event: WheelEvent) {
  let node: Node | null = event.target instanceof Node ? event.target : null;
  while (node && node !== board && node !== document.body && node !== document.documentElement) {
    if (node instanceof HTMLElement && isScrollableY(readBox(node))) return node;
    node = node.parentNode;
  }
  return null;
}

type Pending = {
  nestedEl: HTMLElement | null;
  board: HTMLElement;
  nestedBefore: number;
  boardBefore: number;
  boardLeftBefore: number;
  pageBefore: number;
  nested: number;
  boardDelta: number;
  page: number;
  deltaX: number;
};

const pendingByBoard = new WeakMap<HTMLElement, Pending>();

function missed(moved: number, wanted: number) {
  if (wanted === 0) return false;
  return Math.abs(moved) < Math.abs(wanted) * 0.5;
}

// A tick the browser will not let us cancel. It scrolls the latched box and drops the
// remainder. After that default scroll, move whatever it did not move. One frame collects
// every tick so a second tick does not see the first correction and skip itself.
function rememberUncancelable(board: HTMLElement, nestedEl: HTMLElement | null, plan: Extract<WheelPlan, { kind: "chain" }>) {
  let job = pendingByBoard.get(board);
  if (!job) {
    const root = document.scrollingElement;
    job = {
      nestedEl, board,
      nestedBefore: nestedEl ? nestedEl.scrollTop : 0,
      boardBefore: board.scrollTop,
      boardLeftBefore: board.scrollLeft,
      pageBefore: root ? root.scrollTop : window.scrollY,
      nested: 0, boardDelta: 0, page: 0, deltaX: 0,
    };
    pendingByBoard.set(board, job);
    requestAnimationFrame(() => {
      const pending = pendingByBoard.get(board);
      pendingByBoard.delete(board);
      if (!pending) return;
      if (pending.nestedEl && missed(pending.nestedEl.scrollTop - pending.nestedBefore, pending.nested)) pending.nestedEl.scrollTop += pending.nested;
      if (missed(pending.board.scrollTop - pending.boardBefore, pending.boardDelta)) pending.board.scrollTop += pending.boardDelta;
      if (missed(pending.board.scrollLeft - pending.boardLeftBefore, pending.deltaX)) pending.board.scrollLeft += pending.deltaX;
      const pageNow = document.scrollingElement ? document.scrollingElement.scrollTop : window.scrollY;
      if (missed(pageNow - pending.pageBefore, pending.page)) scrollPageBy(pending.board, pending.page);
    });
  }
  job.nested += plan.nested;
  job.boardDelta += plan.board;
  job.page += plan.page;
  job.deltaX += plan.deltaX;
}

/** Attach-point for the schedule box. Listener must be { passive: false } so preventDefault works. */
export function handleScheduleWheel(board: HTMLElement, event: WheelEvent) {
  const nestedEl = nestedScroller(board, event);
  const fontSize = Number.parseFloat(getComputedStyle(board).fontSize);
  const plan = planScheduleWheel({
    shiftKey: event.shiftKey,
    ctrlKey: event.ctrlKey,
    deltaX: event.deltaX,
    deltaY: event.deltaY,
    deltaMode: event.deltaMode,
    nested: nestedEl ? [readBox(nestedEl)] : [],
    board: { scrollTop: board.scrollTop, clientHeight: board.clientHeight, scrollHeight: board.scrollHeight },
    lineHeight: Number.isFinite(fontSize) ? fontSize : 16,
    pageHeight: window.innerHeight || 800,
  });
  if (plan.kind === "native") return;
  if (!event.cancelable) {
    rememberUncancelable(board, nestedEl, plan);
    return;
  }
  event.preventDefault();
  if (plan.nested && nestedEl) nestedEl.scrollTop += plan.nested;
  if (plan.board) board.scrollTop += plan.board;
  if (plan.deltaX) board.scrollLeft += plan.deltaX;
  if (plan.page) scrollPageBy(board, plan.page);
}
