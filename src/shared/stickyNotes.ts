// The rules for sticky notes, shared by the backend (convex/stickyNotes.ts) and the window (StickyNotes.tsx).

export const STICKY_COLORS = ['yellow', 'orange', 'pink', 'purple', 'blue', 'green'] as const;
export type StickyColor = (typeof STICKY_COLORS)[number];

export const STICKY_TEXT_MAX = 5000;
export const STICKY_NOTES_MAX = 200;
export const STICKY_SIZE = { w: 240, h: 220, minW: 180, minH: 140, maxW: 640, maxH: 640 } as const;

export interface StickyBox { x: number; y: number; w: number; h: number }

export const isStickyColor = (c: string): c is StickyColor => (STICKY_COLORS as readonly string[]).includes(c);

const between = (n: number, min: number, max: number): number => Math.min(Math.max(Math.round(Number.isFinite(n) ? n : min), min), Math.max(min, max));

/** A size within the limits and a position no further out than the largest screen yoji would run on. */
export const cleanBox = ({ x, y, w, h }: StickyBox): StickyBox => ({
  x: between(x, 0, 10_000),
  y: between(y, 0, 10_000),
  w: between(w, STICKY_SIZE.minW, STICKY_SIZE.maxW),
  h: between(h, STICKY_SIZE.minH, STICKY_SIZE.maxH),
});

/** Where a note is drawn in a window this big: wholly inside it, so one saved on a larger window can still be reached. */
export function fitBox(box: StickyBox, width: number, height: number): StickyBox {
  const w = between(box.w, STICKY_SIZE.minW, Math.min(STICKY_SIZE.maxW, width)), h = between(box.h, STICKY_SIZE.minH, Math.min(STICKY_SIZE.maxH, height));
  return { x: between(box.x, 0, width - w), y: between(box.y, 0, height - h), w, h };
}

/** The room the notes list takes at the window's right edge (.st-list in StickyNotes.css). */
const LIST_ROOM = 314;

/** Where a new note lands: near the top, beside the list it is made from, each one stepped down and left of the last so none hides another. */
export function newBox(count: number, width: number, height: number): StickyBox {
  const step = (count % 8) * 28;
  return fitBox({ x: width - STICKY_SIZE.w - LIST_ROOM - step, y: 72 + step, w: STICKY_SIZE.w, h: STICKY_SIZE.h }, width, height);
}
