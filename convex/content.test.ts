// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');

afterEach(() => {
  vi.unstubAllEnvs();
});

async function deployment() {
  vi.stubEnv('YOJI_DEV_OPEN', '');
  const t = convexTest(schema, modules);
  const { userId, session } = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'owner@example.com' });
    await ctx.db.insert('owner', { userId, at: Date.now() });
    return { userId, session: await ctx.db.insert('authSessions', { userId, expirationTime: Date.now() + 3_600_000 }) };
  });
  return t.withIdentity({ subject: `${userId}|${session}` });
}

const H = 3600e3;

describe('content board', () => {
  it('adds pieces to a stage in order and refuses an empty title', async () => {
    const t = await deployment();
    const a = await t.mutation(api.content.create, { title: '  First  ', stage: 'idea' });
    const b = await t.mutation(api.content.create, { title: 'Second', stage: 'idea' });
    const rows = await t.query(api.content.list, {});
    expect(rows.find((r) => r._id === a)).toMatchObject({ title: 'First', order: 0, stage: 'idea' });
    expect(rows.find((r) => r._id === b)?.order).toBe(1);
    await expect(t.mutation(api.content.create, { title: '   ' })).rejects.toThrow();
  });

  it('moves a piece to another stage before a card, and renumbers that stage', async () => {
    const t = await deployment();
    const a = await t.mutation(api.content.create, { title: 'A', stage: 'editing' });
    const b = await t.mutation(api.content.create, { title: 'B', stage: 'editing' });
    const c = await t.mutation(api.content.create, { title: 'C', stage: 'idea' });
    await t.mutation(api.content.move, { id: c, stage: 'editing', before: a });
    const rows = (await t.query(api.content.list, {})).filter((r) => r.stage === 'editing').sort((x, y) => x.order - y.order);
    expect(rows.map((r) => r._id)).toEqual([c, a, b]);
    expect(rows.map((r) => r.order)).toEqual([0, 1, 2]);
  });

  it('gives a first due time the default reminder, and a changed one fires again', async () => {
    const t = await deployment();
    const id = await t.mutation(api.content.create, { title: 'Video' });
    await t.mutation(api.content.update, { id, dueAt: 10 * H });
    let row = (await t.query(api.content.list, {})).find((r) => r._id === id);
    expect(row).toMatchObject({ dueAt: 10 * H, remindBefore: 60, remindedFor: null });

    await t.mutation(api.content.markReminded, { id, dueAt: 10 * H });
    row = (await t.query(api.content.list, {})).find((r) => r._id === id);
    expect(row?.remindedFor).toBe(10 * H);

    await t.mutation(api.content.update, { id, dueAt: 20 * H });
    row = (await t.query(api.content.list, {})).find((r) => r._id === id);
    expect(row).toMatchObject({ dueAt: 20 * H, remindedFor: null });
  });

  it('ignores a stale reminder mark, clears the reminder with the due time, and rejects odd reminder times', async () => {
    const t = await deployment();
    const id = await t.mutation(api.content.create, { title: 'Video', dueAt: 10 * H });
    await t.mutation(api.content.markReminded, { id, dueAt: 5 * H });
    expect((await t.query(api.content.list, {})).find((r) => r._id === id)?.remindedFor).toBeNull();
    await expect(t.mutation(api.content.update, { id, remindBefore: 7 })).rejects.toThrow();
    await t.mutation(api.content.update, { id, dueAt: null });
    expect((await t.query(api.content.list, {})).find((r) => r._id === id)).toMatchObject({ dueAt: null, remindBefore: null });
  });

  it('keeps known platforms and deletes', async () => {
    const t = await deployment();
    const id = await t.mutation(api.content.create, { title: 'Video' });
    await t.mutation(api.content.update, { id, platforms: ['youtube', 'bogus', 'x'] });
    expect((await t.query(api.content.list, {})).find((r) => r._id === id)?.platforms).toEqual(['x', 'youtube']);
    await t.mutation(api.content.remove, { id });
    expect(await t.query(api.content.list, {})).toEqual([]);
  });

  it('is for the owner only', async () => {
    vi.stubEnv('YOJI_DEV_OPEN', '');
    const t = convexTest(schema, modules);
    await expect(t.query(api.content.list, {})).rejects.toThrow();
  });
});

describe('snooze', () => {
  it('moves the reminder to the snoozed time, and firing or a new due time clears it', async () => {
    const t = await deployment();
    const due = Date.now() + 5 * H;
    const id = await t.mutation(api.content.create, { title: 'S', dueAt: due });
    await t.mutation(api.content.markReminded, { id, dueAt: due });
    const until = Date.now() + 2 * H;
    await t.mutation(api.content.snooze, { id, until });
    expect((await t.query(api.content.list, {})).find((r) => r._id === id)).toMatchObject({ snoozedUntil: until, remindedFor: null });
    await t.mutation(api.content.markReminded, { id, dueAt: due });
    expect((await t.query(api.content.list, {})).find((r) => r._id === id)).toMatchObject({ snoozedUntil: null, remindedFor: due });
    await t.mutation(api.content.snooze, { id, until });
    await t.mutation(api.content.update, { id, dueAt: due + H });
    expect((await t.query(api.content.list, {})).find((r) => r._id === id)?.snoozedUntil).toBeNull();
  });

  it('refuses a past time, a time over a year out, and a piece with no reminder', async () => {
    const t = await deployment();
    const id = await t.mutation(api.content.create, { title: 'S', dueAt: Date.now() + H });
    await expect(t.mutation(api.content.snooze, { id, until: Date.now() - 1000 })).rejects.toThrow();
    await expect(t.mutation(api.content.snooze, { id, until: Date.now() + 400 * 86400e3 })).rejects.toThrow();
    const bare = await t.mutation(api.content.create, { title: 'No due' });
    await expect(t.mutation(api.content.snooze, { id: bare, until: Date.now() + H })).rejects.toThrow();
  });
});
