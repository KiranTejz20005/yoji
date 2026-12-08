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
  const raw = convexTest(schema, modules);
  const { userId, session } = await raw.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'owner@example.com' });
    await ctx.db.insert('owner', { userId, at: Date.now() });
    return { userId, session: await ctx.db.insert('authSessions', { userId, expirationTime: Date.now() + 3_600_000 }) };
  });
  return { t: raw.withIdentity({ subject: `${userId}|${session}` }), raw };
}

const store = (raw: Awaited<ReturnType<typeof deployment>>['raw'], bytes: string, type: string) => raw.run((ctx) => ctx.storage.store(new Blob([bytes], { type })));
const has = (raw: Awaited<ReturnType<typeof deployment>>['raw'], id: string) => raw.run(async (ctx) => !!(await ctx.db.system.get(id as never)));

describe('Resources: links and folders', () => {
  it('files pasted links by use, or into the folder given, and skips repeats', async () => {
    const { t } = await deployment();
    expect(await t.mutation(api.links.addFromText, { text: 'see https://github.com/a/b and https://www.figma.com/file/1' })).toEqual({ added: 2, duplicates: 0 });
    expect(await t.mutation(api.links.addFromText, { text: 'https://github.com/a/b https://example.org/x', folder: 'learn' })).toEqual({ added: 1, duplicates: 1 });
    const links = await t.query(api.links.list, {});
    expect(Object.fromEntries(links.map((l) => [new URL(l.url).hostname, l.category]))).toEqual({ 'github.com': 'build', 'www.figma.com': 'design', 'example.org': 'learn' });
  });

  it('refuses text with no links and a folder that does not exist', async () => {
    const { t } = await deployment();
    await expect(t.mutation(api.links.addFromText, { text: 'nothing here' })).rejects.toThrow(/No links/);
    await expect(t.mutation(api.links.addFromText, { text: 'https://a.com/x', folder: 'c_nope' })).rejects.toThrow(/folder/);
  });

  it('makes, recolours, renames and deletes folders; a deleted folder sends everything to other', async () => {
    const { t } = await deployment();
    const key = await t.mutation(api.links.saveFolder, { name: '  Trip   plans ', color: '#ef5350' });
    await t.mutation(api.links.saveFolder, { folder: 'build', color: '#4c8dff', name: 'Code' });
    await t.mutation(api.links.saveFolder, { folder: 'build', name: '' });
    const rows = await t.query(api.links.folders, {});
    expect(rows.find((r) => r.key === key)).toMatchObject({ name: 'Trip plans', color: '#ef5350', custom: true });
    expect(rows.find((r) => r.key === 'build')).toMatchObject({ name: null, color: '#4c8dff', custom: false });
    await t.mutation(api.links.addFromText, { text: 'https://a.com/x', folder: key });
    const note = await t.mutation(api.resources.createNote, { folder: key, title: 'Ideas' });
    await t.mutation(api.links.removeFolder, { folder: key });
    expect((await t.query(api.links.list, {}))[0]!.category).toBe('other');
    expect((await t.query(api.resources.notes, {})).find((n) => n._id === note)!.folder).toBe('other');
    await expect(t.mutation(api.links.removeFolder, { folder: 'build' })).rejects.toThrow(/made/);
    await expect(t.mutation(api.links.saveFolder, { folder: 'build', color: '#123456' })).rejects.toThrow(/colou?r/);
  });
});

describe('Resources: files, notes and comments', () => {
  it('keeps an upload in a folder and refuses what Files would', async () => {
    const { t, raw } = await deployment();
    const storageId = await store(raw, '%PDF-1.4 hi', 'application/pdf');
    await t.action(api.resources.addFile, { storageId, name: String.raw`C:\docs\ Brief  v2.pdf`, folder: 'learn' });
    const files = await t.query(api.resources.files, {});
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ name: 'Brief v2.pdf', folder: 'learn', type: 'application/pdf' });
    expect(files[0]!.url).toBeTruthy();
    const empty = await store(raw, '', 'text/plain');
    await expect(t.action(api.resources.addFile, { storageId: empty, name: 'a.txt', folder: 'learn' })).rejects.toThrow(/empty/);
    expect(await has(raw, empty)).toBe(false);
    const orphan = await store(raw, 'x', 'text/plain');
    await expect(t.action(api.resources.addFile, { storageId: orphan, name: 'a.txt', folder: 'c_gone' })).rejects.toThrow(/folder/);
    expect(await has(raw, orphan)).toBe(false);
  });

  it('creates a note as a document, saves it by revision, renames it, moves it and deletes it', async () => {
    const { t } = await deployment();
    const id = await t.mutation(api.resources.createNote, { folder: 'build' });
    const doc = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'ship it' }] }] });
    expect(await t.mutation(api.resources.updateNote, { id, title: ' Plan ', content: doc, revision: 0 })).toMatchObject({ revision: 1 });
    await expect(t.mutation(api.resources.updateNote, { id, title: 'Plan', content: doc, revision: 0 })).rejects.toThrow(/another window/);
    await expect(t.mutation(api.resources.updateNote, { id, title: 'Plan', content: '{nope', revision: 1 })).rejects.toThrow(/Invalid/);
    await t.mutation(api.resources.saveNote, { id, title: 'Roadmap' });
    await t.mutation(api.resources.moveItem, { kind: 'note', id, folder: 'learn' });
    expect((await t.query(api.resources.notes, {}))[0]).toMatchObject({ title: 'Roadmap', body: 'ship it', folder: 'learn', revision: 2, content: doc });
    await expect(t.mutation(api.resources.moveItem, { kind: 'note', id, folder: 'c_nope' })).rejects.toThrow(/folder/);
    await t.mutation(api.resources.removeNote, { id });
    expect(await t.query(api.resources.notes, {})).toEqual([]);
  });

  it('keeps notes out of Documents and opens older plain-text notes as documents', async () => {
    const { t, raw } = await deployment();
    await t.mutation(api.resources.createNote, { folder: 'build', title: 'In resources' });
    await raw.run((ctx) => ctx.db.insert('resourceNotes', { folder: 'build', title: 'Old', body: 'line one\nline two', createdAt: 1, updatedAt: 1 }));
    expect(await t.query(api.documents.list, {})).toEqual([]);
    const old = (await t.query(api.resources.notes, {})).find((n) => n.title === 'Old')!;
    expect(old.revision).toBe(0);
    expect(JSON.parse(old.content).content).toHaveLength(2);
    await t.mutation(api.resources.updateNote, { id: old._id, title: 'Old', content: old.content, revision: 0 });
  });

  it('copies a note into a new one', async () => {
    const { t } = await deployment();
    const doc = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'keep me' }] }] });
    await t.mutation(api.resources.createNote, { folder: 'read', title: 'Copy of Plan', content: doc });
    expect((await t.query(api.resources.notes, {}))[0]).toMatchObject({ title: 'Copy of Plan', body: 'keep me', folder: 'read' });
  });

  it('comments on links, files and notes, edits and removes them, and drops them with the item', async () => {
    const { t, raw } = await deployment();
    await t.mutation(api.links.addFromText, { text: 'https://github.com/a/b' });
    const link = (await t.query(api.links.list, {}))[0]!._id;
    const note = await t.mutation(api.resources.createNote, { folder: 'build' });
    const storageId = await store(raw, '%PDF-1.4 hi', 'application/pdf');
    const file = await t.action(api.resources.addFile, { storageId, name: 'a.pdf', folder: 'build' });
    await t.mutation(api.resources.addComment, { kind: 'link', itemId: link, text: '  worth reading ' });
    await t.mutation(api.resources.addComment, { kind: 'note', itemId: note, text: 'todo' });
    await t.mutation(api.resources.addComment, { kind: 'file', itemId: file, text: 'v2 is out' });
    await expect(t.mutation(api.resources.addComment, { kind: 'note', itemId: note, text: '   ' })).rejects.toThrow(/something/);
    let all = await t.query(api.resources.comments, {});
    expect(all.map((c) => c.text).sort()).toEqual(['todo', 'v2 is out', 'worth reading']);
    const first = all.find((c) => c.itemId === link)!;
    await t.mutation(api.resources.editComment, { id: first._id, text: 'read this first' });
    all = await t.query(api.resources.comments, {});
    expect(all.find((c) => c._id === first._id)).toMatchObject({ text: 'read this first' });
    expect(all.find((c) => c._id === first._id)!.editedAt).not.toBeNull();
    await t.mutation(api.resources.removeComment, { id: first._id });
    await t.mutation(api.resources.removeNote, { id: note });
    await t.mutation(api.resources.removeFile, { id: file });
    expect(await t.query(api.resources.comments, {})).toEqual([]);
    expect(await has(raw, storageId)).toBe(false);
  });

  it('removes a link’s comments with it', async () => {
    const { t } = await deployment();
    await t.mutation(api.links.addFromText, { text: 'https://github.com/a/b' });
    const link = (await t.query(api.links.list, {}))[0]!._id;
    await t.mutation(api.resources.addComment, { kind: 'link', itemId: link, text: 'hi' });
    await t.mutation(api.links.remove, { ids: [link] });
    expect(await t.query(api.resources.comments, {})).toEqual([]);
  });
});

describe('Resources: tags and progress', () => {
  async function aLink() {
    const d = await deployment();
    await d.t.mutation(api.links.addFromText, { text: 'https://example.org/a' });
    const [link] = await d.t.query(api.links.list, {});
    return { ...d, link: link._id as string };
  }

  it('keeps cleaned tags and a hand-set progress, each change leaving the other alone', async () => {
    const { t, link } = await aLink();
    await t.mutation(api.resources.setMeta, { kind: 'link', itemId: link, tags: ['#System Design', 'system-design', 'Cache'] });
    await t.mutation(api.resources.setMeta, { kind: 'link', itemId: link, percent: 40 });
    expect(await t.query(api.resources.meta, {})).toMatchObject([{ itemId: link, tags: ['system-design', 'cache'], status: 'doing', percent: 40 }]);
    await t.mutation(api.resources.setMeta, { kind: 'link', itemId: link, status: 'done' });
    expect(await t.query(api.resources.meta, {})).toMatchObject([{ tags: ['system-design', 'cache'], status: 'done', percent: 100 }]);
  });

  it('forgets an item that has no tags and no progress, and one that is deleted', async () => {
    const { t, link } = await aLink();
    await t.mutation(api.resources.setMeta, { kind: 'link', itemId: link, tags: ['a'], percent: 10 });
    await t.mutation(api.resources.setMeta, { kind: 'link', itemId: link, tags: [], percent: 0 });
    expect(await t.query(api.resources.meta, {})).toEqual([]);
    await t.mutation(api.resources.setMeta, { kind: 'link', itemId: link, tags: ['b'] });
    await t.mutation(api.links.remove, { ids: [link as never] });
    expect(await t.query(api.resources.meta, {})).toEqual([]);
  });

  it('refuses an item that is not there', async () => {
    const { t, link } = await aLink();
    await t.mutation(api.links.remove, { ids: [link as never] });
    await expect(t.mutation(api.resources.setMeta, { kind: 'link', itemId: link, tags: ['a'] })).rejects.toThrow(/isn’t there/);
  });
});
