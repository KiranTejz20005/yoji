// @vitest-environment edge-runtime
/// <reference types="vite/client" />
// A plain chat's row menu on the Mac and the phone, on the backend: Rename, Mark as read or unread on the readAt the
// status uses (plainChatStatus.test.ts), Archive (and back, or by sending again), and Delete. Each one is the owner's
// alone, and none of them touches a yoji Agent chat.
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';
import { SIGN_IN } from './lib';
import { archivedChats, panelChats, plainChatState } from '../src/shared/agentsPanel';

const modules = import.meta.glob('./**/*.ts');
const NOW = Date.parse('2026-12-01T22:00:00Z');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type T = ReturnType<typeof convexTest>;

/** A plain chat you sent in at NOW - 5 s and opened at NOW - 1 s, whose reply finished at NOW - 4 s; `working` leaves the reply running. */
async function chat(t: T, title: string, { working = false, plain = true } = {}): Promise<{ chat: Id<'agentChats'>; reply: Id<'agentMessages'> }> {
  return t.run(async (ctx) => {
    const chat = await ctx.db.insert('agentChats', { title, createdAt: NOW - 10_000, updatedAt: NOW - 5_000, readAt: NOW - 1_000, ...(plain ? { plain: true } : {}) });
    await ctx.db.insert('agentMessages', { chatId: chat, role: 'user', text: 'Which shovel for wet snow?', status: 'done', steps: [], cards: [], createdAt: NOW - 5_000 });
    const reply = await ctx.db.insert('agentMessages', { chatId: chat, role: 'assistant', text: working ? '' : 'A narrow steel blade.', status: working ? 'working' : 'done', steps: [], cards: [], createdAt: NOW - 4_999, ...(working ? {} : { doneAt: NOW - 4_000 }) });
    return { chat, reply };
  });
}

const rows = (t: T) => t.query(api.plainChats.list, {});
const row = async (t: T, id: Id<'agentChats'>) => (await rows(t)).find((c) => c._id === id);

describe('renaming a plain chat', () => {
  it('takes the new name, tidied, on every device', async () => {
    const t = convexTest(schema, modules);
    const { chat: id } = await chat(t, 'how much is a shovel');
    await t.mutation(api.plainChats.rename, { chatId: id, title: '  Snow   shovels ' });
    expect((await row(t, id))?.title).toBe('Snow shovels');
  });

  it('refuses an empty or overlong name and keeps the old one', async () => {
    const t = convexTest(schema, modules);
    const { chat: id } = await chat(t, 'Snow shovels');
    await expect(t.mutation(api.plainChats.rename, { chatId: id, title: '   ' })).rejects.toThrow('Give the chat a name');
    await expect(t.mutation(api.plainChats.rename, { chatId: id, title: 'x'.repeat(61) })).rejects.toThrow('at most 60');
    expect((await row(t, id))?.title).toBe('Snow shovels');
  });

  it('never renames a yoji Agent chat', async () => {
    const t = convexTest(schema, modules);
    const { chat: id } = await chat(t, 'Plan the week', { plain: false });
    await expect(t.mutation(api.plainChats.rename, { chatId: id, title: 'Renamed' })).rejects.toThrow('That chat was deleted');
    expect((await t.run((ctx) => ctx.db.get(id)))?.title).toBe('Plan the week');
  });
});

describe('marking a plain chat read or unread', () => {
  it('brings back its newest reply as unread, counted, and clears it again', async () => {
    const t = convexTest(schema, modules);
    const { chat: id } = await chat(t, 'Snow shovels');
    expect(plainChatState((await row(t, id))!)).toEqual({ state: 'ready', unread: false });
    await t.mutation(api.plainChats.read, { chatId: id, read: false });
    expect(plainChatState((await row(t, id))!)).toEqual({ state: 'ready', unread: true });
    expect(await t.query(api.attention.counts, {})).toMatchObject({ chats: 1 });
    await t.mutation(api.plainChats.read, { chatId: id });
    expect(plainChatState((await row(t, id))!)).toEqual({ state: 'ready', unread: false });
    expect(await t.query(api.attention.counts, {})).toMatchObject({ chats: 0 });
  });

  it('leaves a chat whose reply is still running alone', async () => {
    const t = convexTest(schema, modules);
    const { chat: id } = await chat(t, 'Snow shovels', { working: true });
    await t.mutation(api.plainChats.read, { chatId: id, read: false });
    expect((await row(t, id))?.readAt).toBe(NOW - 1_000);
  });
});

describe('archiving a plain chat', () => {
  it('moves it to Archived, where it stops counting, and back', async () => {
    const t = convexTest(schema, modules);
    const { chat: id } = await chat(t, 'Snow shovels');
    await t.mutation(api.plainChats.read, { chatId: id, read: false });
    await t.mutation(api.plainChats.archive, { chatId: id, archived: true });
    const list = await rows(t);
    expect(panelChats([], [], list)).toEqual([]);
    expect(archivedChats([], [], list).map((c) => c.key)).toEqual([`plain:${id}`]);
    expect(await t.query(api.attention.counts, {})).toMatchObject({ chats: 0 });
    await t.mutation(api.plainChats.archive, { chatId: id, archived: false });
    expect(panelChats([], [], await rows(t)).map((c) => c.key)).toEqual([`plain:${id}`]);
    expect(await t.query(api.attention.counts, {})).toMatchObject({ chats: 1 });
  });

  it('brings it back when you send in it again', async () => {
    const t = convexTest(schema, modules);
    const { chat: id } = await chat(t, 'Snow shovels');
    await t.mutation(api.plainChats.archive, { chatId: id, archived: true });
    expect((await row(t, id))?.archived).toBe(true);
    await t.mutation(api.plainChats.send, { chatId: id, text: 'And for powder?', today: '2026-12-01', timezone: 'America/New_York' });
    expect((await row(t, id))?.archived).toBeUndefined();
  });
});

describe('deleting a plain chat', () => {
  it('takes its messages and their files with it, and a reply still running finds nothing to finish', async () => {
    const t = convexTest(schema, modules);
    const { chat: id, reply } = await chat(t, 'Snow shovels', { working: true });
    const file = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['%PDF-1.4'], { type: 'application/pdf' }));
      await ctx.db.insert('agentMessages', { chatId: id, role: 'user', text: '', status: 'done', steps: [], cards: [], files: [{ storageId, name: 'manual.pdf', type: 'application/pdf', bytes: 8 }], createdAt: NOW - 6_000 });
      return storageId;
    });
    await t.mutation(api.plainChats.remove, { chatId: id });
    expect(await row(t, id)).toBeUndefined();
    await t.run(async (ctx) => {
      expect(await ctx.db.get(id)).toBeNull();
      expect(await ctx.db.query('agentMessages').withIndex('by_chat', (q) => q.eq('chatId', id)).collect()).toEqual([]);
      expect(await ctx.db.system.get(file)).toBeNull();
    });
    await t.mutation(internal.agent.finish, { messageId: reply, text: 'Late answer', status: 'done' });
    expect(await t.run((ctx) => ctx.db.get(id))).toBeNull();
  });

  it('never deletes a yoji Agent chat', async () => {
    const t = convexTest(schema, modules);
    const { chat: id } = await chat(t, 'Plan the week', { plain: false });
    await t.mutation(api.plainChats.remove, { chatId: id });
    expect(await t.run((ctx) => ctx.db.get(id))).not.toBeNull();
  });
});

describe('the row menu is the owner’s alone', () => {
  it('refuses a caller who isn’t signed in as the owner, and changes nothing', async () => {
    vi.stubEnv('YOJI_DEV_OPEN', '0');
    const t = convexTest(schema, modules);
    const { chat: id } = await chat(t, 'Snow shovels');
    await expect(t.mutation(api.plainChats.rename, { chatId: id, title: 'Mine now' })).rejects.toThrow(SIGN_IN);
    await expect(t.mutation(api.plainChats.read, { chatId: id, read: false })).rejects.toThrow(SIGN_IN);
    await expect(t.mutation(api.plainChats.archive, { chatId: id, archived: true })).rejects.toThrow(SIGN_IN);
    await expect(t.mutation(api.plainChats.remove, { chatId: id })).rejects.toThrow(SIGN_IN);
    const left = await t.run((ctx) => ctx.db.get(id));
    expect(left).toMatchObject({ title: 'Snow shovels', readAt: NOW - 1_000 });
    expect(left?.archivedAt).toBeUndefined();
  });
});
