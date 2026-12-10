// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';
import { fitBox, newBox, STICKY_NOTES_MAX, STICKY_SIZE, STICKY_TEXT_MAX } from '../src/shared/stickyNotes';

const modules = import.meta.glob('./**/*.ts');

afterEach(() => {
  vi.unstubAllEnvs();
});

async function deployment() {
  vi.stubEnv('YOJI_DEV_OPEN', '');
  const raw = convexTest(schema, modules);
  const { userId, session } = await raw.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'owner@example.com' });
    await ctx.db.insert('owner', { userId, at: Date.now() });
    return { userId, session: await ctx.db.insert('authSessions', { userId, expirationTime: Date.now() + 3_600_000 }) };
  });
  return { t: raw.withIdentity({ subject: `${userId}|${session}` }), raw };
}

const box = { x: 40, y: 60, w: 240, h: 220 };

describe('sticky notes', () => {
  it('creates, reads, updates and deletes a note', async () => {
    const { t } = await deployment();
    const id = await t.mutation(api.stickyNotes.create, { color: 'yellow', box });
    expect(await t.query(api.stickyNotes.list, {})).toEqual([expect.objectContaining({ _id: id, text: '', color: 'yellow', pinned: true, ...box })]);

    await t.mutation(api.stickyNotes.update, { id, text: 'Ship it\nFriday' });
    await t.mutation(api.stickyNotes.update, { id, color: 'blue', pinned: false });
    await t.mutation(api.stickyNotes.update, { id, box: { x: 300, y: 12, w: 320, h: 180 } });
    expect((await t.query(api.stickyNotes.list, {}))[0]).toMatchObject({ text: 'Ship it\nFriday', color: 'blue', pinned: false, x: 300, y: 12, w: 320, h: 180 });

    await t.mutation(api.stickyNotes.remove, { id });
    await t.mutation(api.stickyNotes.remove, { id });
    expect(await t.query(api.stickyNotes.list, {})).toEqual([]);
    await expect(t.mutation(api.stickyNotes.update, { id, text: 'late' })).rejects.toThrow(/any more/);
  });

  it('refuses an unknown colour, text that is too long and more notes than it keeps', async () => {
    const { t, raw } = await deployment();
    await expect(t.mutation(api.stickyNotes.create, { color: 'plaid', box })).rejects.toThrow(/colours/);
    const id = await t.mutation(api.stickyNotes.create, { color: 'pink', box });
    await expect(t.mutation(api.stickyNotes.update, { id, text: 'a'.repeat(STICKY_TEXT_MAX + 1) })).rejects.toThrow(/at most/);
    await raw.run(async (ctx) => {
      for (let i = 1; i < STICKY_NOTES_MAX; i++) await ctx.db.insert('stickyNotes', { text: '', color: 'pink', pinned: false, ...box, createdAt: i, updatedAt: i });
    });
    await expect(t.mutation(api.stickyNotes.create, { color: 'pink', box })).rejects.toThrow(/Delete one/);
  });

  it('keeps a note’s size and place within bounds', async () => {
    const { t } = await deployment();
    await t.mutation(api.stickyNotes.create, { color: 'green', box: { x: -50, y: 99_999, w: 1, h: 5000 } });
    expect((await t.query(api.stickyNotes.list, {}))[0]).toMatchObject({ x: 0, y: 10_000, w: STICKY_SIZE.minW, h: STICKY_SIZE.maxH });
  });

  it('is closed to anyone but the owner', async () => {
    const { raw } = await deployment();
    await expect(raw.query(api.stickyNotes.list, {})).rejects.toThrow(/Sign in/);
    await expect(raw.mutation(api.stickyNotes.create, { color: 'yellow', box })).rejects.toThrow(/Sign in/);
  });

  it('draws a note saved on a larger window inside a smaller one', () => {
    expect(fitBox({ x: 1800, y: 900, w: 240, h: 220 }, 1000, 700)).toEqual({ x: 760, y: 480, w: 240, h: 220 });
    const first = newBox(0, 1200, 800), second = newBox(1, 1200, 800);
    expect(second).toMatchObject({ x: first.x - 28, y: first.y + 28 });
  });
});
