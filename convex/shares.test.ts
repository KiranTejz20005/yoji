// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import { describe, expect, it } from 'vitest';
import { internal } from './_generated/api';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');
type Link = { token: string; createdAt: number };
const create = makeFunctionReference<'mutation', { title?: string; content?: string }, string>('documents:create');
const update = makeFunctionReference<'mutation', { id: string; title: string; content: string; revision: number }, { revision: number }>('documents:update');
const remove = makeFunctionReference<'mutation', { id: string; revision: number }, null>('documents:remove');
const share = makeFunctionReference<'mutation', { id: string }, Link>('shares:create');
const status = makeFunctionReference<'query', { id: string }, Link | null>('shares:status');
const revoke = makeFunctionReference<'mutation', { id: string }, null>('shares:revoke');
const body = (text: string) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

describe('a document’s shared link', () => {
  it('is an unguessable token, the same one each time, that shows the document as it is now', async () => {
    const t = convexTest(schema, modules);
    const id = await t.mutation(create, { title: 'Plan', content: body('first') });
    expect(await t.query(status, { id })).toBeNull();
    const link = await t.mutation(share, { id });
    expect(link.token).toMatch(/^[0-9a-f]{64}$/);
    expect(await t.mutation(share, { id })).toEqual(link);
    expect(await t.query(status, { id })).toEqual(link);
    expect(await t.query(internal.shares.resolve, { token: link.token })).toMatchObject({ title: 'Plan', content: body('first') });
    await t.mutation(update, { id, title: 'Plan v2', content: body('second'), revision: 0 });
    expect(await t.query(internal.shares.resolve, { token: link.token })).toMatchObject({ title: 'Plan v2', content: body('second') });
  });

  it('stops working when sharing stops, and sharing again makes a different link', async () => {
    const t = convexTest(schema, modules);
    const id = await t.mutation(create, { title: 'Plan', content: body('x') });
    const first = await t.mutation(share, { id });
    await t.mutation(revoke, { id });
    expect(await t.query(internal.shares.resolve, { token: first.token })).toBeNull();
    expect(await t.query(status, { id })).toBeNull();
    const second = await t.mutation(share, { id });
    expect(second.token).not.toBe(first.token);
    expect(await t.query(internal.shares.resolve, { token: first.token })).toBeNull();
  });

  it('stops working when the document is deleted', async () => {
    const t = convexTest(schema, modules);
    const id = await t.mutation(create, { title: 'Plan', content: body('x') });
    const link = await t.mutation(share, { id });
    await t.mutation(remove, { id, revision: 0 });
    expect(await t.query(internal.shares.resolve, { token: link.token })).toBeNull();
    expect(await t.run((ctx) => ctx.db.query('documentShares').collect())).toEqual([]);
  });

  it('answers nothing for a wrong or malformed token, and refuses to share a document that is gone', async () => {
    const t = convexTest(schema, modules);
    expect(await t.query(internal.shares.resolve, { token: 'abc' })).toBeNull();
    expect(await t.query(internal.shares.resolve, { token: '0'.repeat(64) })).toBeNull();
    const id = await t.mutation(create, { title: 'Plan', content: body('x') });
    await t.mutation(remove, { id, revision: 0 });
    await expect(t.mutation(share, { id })).rejects.toThrow(/no longer exists/);
  });
});

type Shared = { token: string; mode: 'view' | 'edit'; expiresAt: number | null; expired: boolean };
const shareWith = makeFunctionReference<'mutation', { id: string; expiresAt?: number; mode?: 'view' | 'edit' }, Shared>('shares:create');
const change = makeFunctionReference<'mutation', { id: string; expiresAt?: number | null; mode?: 'view' | 'edit' }, Shared>('shares:update');
const all = makeFunctionReference<'query', Record<string, never>, { documentId: string; title: string; token: string; mode: string; expired: boolean }[]>('shares:list');
const DAY = 86400e3;

describe('expiry', () => {
  it('stops a link at its expiry and starts it again when the expiry moves out', async () => {
    const t = convexTest(schema, modules);
    const id = await t.mutation(create, { title: 'Plan', content: body('x') });
    const link = await t.mutation(shareWith, { id, expiresAt: Date.now() + DAY });
    expect(link).toMatchObject({ mode: 'view', expired: false });
    expect(await t.query(internal.shares.resolve, { token: link.token })).not.toBeNull();
    await t.run(async (ctx) => { const row = (await ctx.db.query('documentShares').collect())[0]!; await ctx.db.patch(row._id, { expiresAt: Date.now() - 1000 }); });
    expect(await t.query(internal.shares.resolve, { token: link.token })).toBeNull();
    expect(await t.query(status, { id })).toMatchObject({ expired: true });
    const renewed = await t.mutation(change, { id, expiresAt: Date.now() + 7 * DAY });
    expect(renewed).toMatchObject({ token: link.token, expired: false });
    expect(await t.query(internal.shares.resolve, { token: link.token })).not.toBeNull();
    expect(await t.mutation(change, { id, expiresAt: null })).toMatchObject({ expiresAt: null });
  });

  it('refuses an expiry that has passed or is over five years out', async () => {
    const t = convexTest(schema, modules);
    const id = await t.mutation(create, { title: 'Plan', content: body('x') });
    await expect(t.mutation(shareWith, { id, expiresAt: Date.now() - 1000 })).rejects.toThrow(/passed/);
    await expect(t.mutation(shareWith, { id, expiresAt: Date.now() + 6 * 365 * DAY })).rejects.toThrow(/five years/);
  });
});

describe('the list of shares', () => {
  it('has each shared document with its title, mode and state, and drops one that stops', async () => {
    const t = convexTest(schema, modules);
    const a = await t.mutation(create, { title: 'A', content: body('a') });
    const b = await t.mutation(create, { title: 'B', content: body('b') });
    await t.mutation(shareWith, { id: a });
    await t.mutation(shareWith, { id: b, mode: 'edit' });
    const rows = await t.query(all, {});
    expect(rows.map((r) => [r.title, r.mode]).sort()).toEqual([['A', 'view'], ['B', 'edit']]);
    await t.mutation(revoke, { id: a });
    expect((await t.query(all, {})).map((r) => r.title)).toEqual(['B']);
  });
});

const edit = (token: string, markdown: string, revision: number) => t0.mutation(internal.documents.applySharedEdit, { token, markdown, revision });
let t0: ReturnType<typeof convexTest>;

describe('editing through a link', () => {
  const setup = async (content = body('first'), mode: 'view' | 'edit' = 'edit') => {
    t0 = convexTest(schema, modules);
    const id = await t0.mutation(create, { title: 'Plan', content });
    const link = await t0.mutation(shareWith, { id, mode });
    return { id, link };
  };

  it('saves new text and a new title, moves the revision on, and shows up in the document', async () => {
    const { id, link } = await setup();
    const r = await edit(link.token, '# Plan v2\n\nsecond **bold**', 0);
    expect(r).toMatchObject({ ok: true, revision: 1 });
    const seen = await t0.query(internal.shares.resolve, { token: link.token });
    expect(seen).toMatchObject({ title: 'Plan v2', revision: 1 });
    expect(seen?.content).toContain('bold');
    expect(id).toBeTruthy();
  });

  it('refuses a view-only link, an expired link, a wrong token and a stale revision', async () => {
    const view = await setup(body('x'), 'view');
    expect(await edit(view.link.token, 'hi', 0)).toMatchObject({ ok: false, status: 403 });
    const { link } = await setup();
    expect(await edit('0'.repeat(64), 'hi', 0)).toMatchObject({ ok: false, status: 404 });
    expect(await edit(link.token, 'one', 0)).toMatchObject({ ok: true });
    await t0.run(async (ctx) => { const row = (await ctx.db.query('documentShares').collect())[0]!; await ctx.db.patch(row._id, { editedAt: 0 }); });
    expect(await edit(link.token, 'two', 0)).toMatchObject({ ok: false, status: 409 });
    await t0.run(async (ctx) => { const row = (await ctx.db.query('documentShares').collect())[0]!; await ctx.db.patch(row._id, { expiresAt: Date.now() - 1 }); });
    expect(await edit(link.token, 'three', 1)).toMatchObject({ ok: false, status: 404 });
  });

  it('paces edits, refuses text over the limit, and never drops content Markdown cannot hold', async () => {
    const { link } = await setup();
    expect(await edit(link.token, 'one', 0)).toMatchObject({ ok: true });
    expect(await edit(link.token, 'two', 1)).toMatchObject({ ok: false, status: 429 });
    await t0.run(async (ctx) => { const row = (await ctx.db.query('documentShares').collect())[0]!; await ctx.db.patch(row._id, { editedAt: 0 }); });
    expect(await edit(link.token, 'x'.repeat(250_001), 1)).toMatchObject({ ok: false, status: 422 });
    const file = JSON.stringify({ type: 'doc', content: [{ type: 'fileAttachment', attrs: { src: 'https://example.com/a.pdf', name: 'a.pdf' } }] });
    const hold = await setup(body('x'));
    await t0.run(async (ctx) => { await ctx.db.patch(hold.id as never, { content: file }); });
    expect(await edit(hold.link.token, 'overwrite', 0)).toMatchObject({ ok: false, status: 422 });
  });

  it('cannot turn editing on for a document with an attached file, or on a document that is gone', async () => {
    t0 = convexTest(schema, modules);
    const file = JSON.stringify({ type: 'doc', content: [{ type: 'fileAttachment', attrs: { src: 'https://example.com/a.pdf', name: 'a.pdf' } }] });
    const id = await t0.mutation(create, { title: 'F', content: file });
    await expect(t0.mutation(shareWith, { id, mode: 'edit' })).rejects.toThrow(/attached file/);
    const link = await t0.mutation(shareWith, { id });
    expect(link.mode).toBe('view');
    await expect(t0.mutation(change, { id, mode: 'edit' })).rejects.toThrow(/attached file/);
  });

  it('changes mode back to view-only without changing the address', async () => {
    const { id, link } = await setup();
    expect(await t0.mutation(change, { id, mode: 'view' })).toMatchObject({ token: link.token, mode: 'view' });
    expect(await edit(link.token, 'hi', 0)).toMatchObject({ ok: false, status: 403 });
  });
});
