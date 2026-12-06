// The Content page: pieces of content moving through Idea → Planning → Scripting → Editing → To Post → Posted, each with
// platforms, a due time and a reminder. The rules (stages, reminder times, cleaning) are in src/shared/contentPlan.ts.
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { userMutation, userQuery } from './lib';
import { cleanNotes, cleanPlatforms, cleanTitle, DEFAULT_REMIND, isRemindOption, reorder, SNOOZE_MAX_MS } from '../src/shared/contentPlan';

const stage = v.union(v.literal('idea'), v.literal('planning'), v.literal('scripting'), v.literal('editing'), v.literal('toPost'), v.literal('posted'));

export const contentFields = {
  title: v.string(),
  notes: v.string(),
  stage,
  platforms: v.array(v.string()),
  dueAt: v.optional(v.number()),
  /** Minutes before `dueAt` to remind; unset for no reminder. */
  remindBefore: v.optional(v.number()),
  /** The `dueAt` a reminder already fired for. */
  remindedFor: v.optional(v.number()),
  /** Set by Snooze: the reminder fires at this time instead of its usual one. */
  snoozedUntil: v.optional(v.number()),
  order: v.number(),
  createdAt: v.number(),
  updatedAt: v.number(),
};

const gone = () => new ConvexError('That piece isn’t there any more');
const MAX_ITEMS = 2000;

const shaped = (c: Doc<'contentItems'>) => ({
  _id: c._id, title: c.title, notes: c.notes, stage: c.stage, platforms: c.platforms, dueAt: c.dueAt ?? null, remindBefore: c.remindBefore ?? null, remindedFor: c.remindedFor ?? null, snoozedUntil: c.snoozedUntil ?? null, order: c.order, updatedAt: c.updatedAt,
});

export const list = userQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query('contentItems').take(MAX_ITEMS)).map(shaped),
});

async function lastOrder(ctx: MutationCtx, s: Doc<'contentItems'>['stage']): Promise<number> {
  const all = await ctx.db.query('contentItems').take(MAX_ITEMS);
  return all.filter((c) => c.stage === s).reduce((max, c) => Math.max(max, c.order), -1) + 1;
}

export const create = userMutation({
  args: { title: v.string(), stage: v.optional(stage), dueAt: v.optional(v.number()), platforms: v.optional(v.array(v.string())) },
  handler: async (ctx, args): Promise<Id<'contentItems'>> => {
    const title = cleanTitle(args.title);
    if (!title) throw new ConvexError('Give the piece a title');
    const s = args.stage ?? 'idea', now = Date.now();
    if ((await ctx.db.query('contentItems').take(MAX_ITEMS + 1)).length >= MAX_ITEMS) throw new ConvexError('That’s the most pieces the board holds');
    return ctx.db.insert('contentItems', {
      title, notes: '', stage: s, platforms: cleanPlatforms(args.platforms ?? []), order: await lastOrder(ctx, s), createdAt: now, updatedAt: now,
      ...(args.dueAt !== undefined ? { dueAt: args.dueAt, remindBefore: DEFAULT_REMIND } : {}),
    });
  },
});

/** Edits a piece. `dueAt` and `remindBefore` take null to clear; changing either re-arms the reminder. */
export const update = userMutation({
  args: {
    id: v.id('contentItems'),
    title: v.optional(v.string()),
    notes: v.optional(v.string()),
    platforms: v.optional(v.array(v.string())),
    dueAt: v.optional(v.union(v.number(), v.null())),
    remindBefore: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, { id, ...change }): Promise<void> => {
    const c = await ctx.db.get(id);
    if (!c) throw gone();
    const patch: Partial<Doc<'contentItems'>> = { updatedAt: Date.now() };
    if (change.title !== undefined) {
      const title = cleanTitle(change.title);
      if (!title) throw new ConvexError('Give the piece a title');
      patch.title = title;
    }
    if (change.notes !== undefined) patch.notes = cleanNotes(change.notes);
    if (change.platforms !== undefined) patch.platforms = cleanPlatforms(change.platforms);
    if (change.remindBefore !== undefined && change.remindBefore !== null && !isRemindOption(change.remindBefore)) throw new ConvexError('Pick one of the reminder times');
    if (change.dueAt !== undefined) {
      patch.dueAt = change.dueAt ?? undefined;
      // A first due time starts with the default reminder; a new one fires again.
      if (change.dueAt !== null && c.remindBefore === undefined && change.remindBefore === undefined) patch.remindBefore = DEFAULT_REMIND;
      if (change.dueAt === null) patch.remindBefore = undefined;
      patch.remindedFor = undefined;
      patch.snoozedUntil = undefined;
    }
    if (change.remindBefore !== undefined) {
      patch.remindBefore = change.remindBefore ?? undefined;
      patch.remindedFor = undefined;
      patch.snoozedUntil = undefined;
    }
    await ctx.db.patch(id, patch);
  },
});

/** Moves a piece to a stage, before another piece there or last, and renumbers that stage. */
export const move = userMutation({
  args: { id: v.id('contentItems'), stage, before: v.optional(v.union(v.id('contentItems'), v.null())) },
  handler: async (ctx, { id, stage: to, before }): Promise<void> => {
    const c = await ctx.db.get(id);
    if (!c) throw gone();
    const all = await ctx.db.query('contentItems').take(MAX_ITEMS);
    const there = all.filter((x) => x.stage === to).sort((a, b) => a.order - b.order);
    const ids = reorder(there, id, before ?? null);
    await ctx.db.patch(id, { stage: to, updatedAt: Date.now() });
    for (const [order, key] of ids.entries()) {
      const row = key === id ? c : there.find((x) => x._id === key);
      if (row && (row.order !== order || key === id)) await ctx.db.patch(key as Id<'contentItems'>, { order });
    }
  },
});

/** Records that a piece's reminder fired for its current due time, so it doesn't fire again on this or another device. */
export const markReminded = userMutation({
  args: { id: v.id('contentItems'), dueAt: v.number() },
  handler: async (ctx, { id, dueAt }): Promise<void> => {
    const c = await ctx.db.get(id);
    if (c && c.dueAt === dueAt) await ctx.db.patch(id, { remindedFor: dueAt, snoozedUntil: undefined });
  },
});

/** Snoozes a piece's reminder: it fires again at `until` (a future time within a year), on whichever device is running. */
export const snooze = userMutation({
  args: { id: v.id('contentItems'), until: v.number() },
  handler: async (ctx, { id, until }): Promise<void> => {
    const c = await ctx.db.get(id);
    if (!c) throw gone();
    const now = Date.now();
    if (!Number.isFinite(until) || until <= now) throw new ConvexError('Pick a time that hasn’t passed');
    if (until > now + SNOOZE_MAX_MS) throw new ConvexError('Snooze for a year at most');
    if (c.dueAt === undefined || c.remindBefore === undefined) throw new ConvexError('Set a due time and a reminder first');
    await ctx.db.patch(id, { snoozedUntil: until, remindedFor: undefined });
  },
});

export const remove = userMutation({
  args: { id: v.id('contentItems') },
  handler: async (ctx, { id }): Promise<void> => {
    if (await ctx.db.get(id)) await ctx.db.delete(id);
  },
});
