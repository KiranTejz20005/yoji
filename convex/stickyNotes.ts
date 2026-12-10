// Sticky notes: short coloured notes you can pin over the window. Everything about one, including where it sits and
// whether it is pinned, is kept here, so it comes back the same on every computer. Rules in src/shared/stickyNotes.ts.
import { ConvexError, v } from 'convex/values';
import { userMutation, userQuery } from './lib';
import { cleanBox, isStickyColor, STICKY_NOTES_MAX, STICKY_TEXT_MAX } from '../src/shared/stickyNotes';

export const stickyNoteFields = { text: v.string(), color: v.string(), pinned: v.boolean(), x: v.number(), y: v.number(), w: v.number(), h: v.number(), createdAt: v.number(), updatedAt: v.number() };

const box = v.object({ x: v.number(), y: v.number(), w: v.number(), h: v.number() });

function checkText(text: string): string {
  if (text.length > STICKY_TEXT_MAX) throw new ConvexError(`A sticky note holds at most ${STICKY_TEXT_MAX} characters`);
  return text;
}

function checkColor(color: string): string {
  if (!isStickyColor(color)) throw new ConvexError('That isn’t one of the note colours');
  return color;
}

/** Every note, oldest first. */
export const list = userQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query('stickyNotes').take(STICKY_NOTES_MAX)).map(({ _creationTime, ...note }) => note),
});

export const create = userMutation({
  args: { color: v.string(), box, text: v.optional(v.string()), pinned: v.optional(v.boolean()) },
  handler: async (ctx, { color, box: at, text, pinned }) => {
    if ((await ctx.db.query('stickyNotes').take(STICKY_NOTES_MAX)).length >= STICKY_NOTES_MAX) throw new ConvexError(`You can keep ${STICKY_NOTES_MAX} sticky notes. Delete one to add another`);
    const now = Date.now();
    return ctx.db.insert('stickyNotes', { text: checkText(text ?? ''), color: checkColor(color), pinned: pinned ?? true, ...cleanBox(at), createdAt: now, updatedAt: now });
  },
});

/** Saves whichever of a note's text, colour, pin and place are given; the rest stay as they are. */
export const update = userMutation({
  args: { id: v.id('stickyNotes'), text: v.optional(v.string()), color: v.optional(v.string()), pinned: v.optional(v.boolean()), box: v.optional(box) },
  handler: async (ctx, { id, text, color, pinned, box: at }): Promise<void> => {
    if (!(await ctx.db.get(id))) throw new ConvexError('That note isn’t there any more');
    await ctx.db.patch(id, {
      ...(text === undefined ? {} : { text: checkText(text), updatedAt: Date.now() }),
      ...(color === undefined ? {} : { color: checkColor(color) }),
      ...(pinned === undefined ? {} : { pinned }),
      ...(at ? cleanBox(at) : {}),
    });
  },
});

export const remove = userMutation({
  args: { id: v.id('stickyNotes') },
  handler: async (ctx, { id }): Promise<void> => {
    if (await ctx.db.get(id)) await ctx.db.delete(id);
  },
});
