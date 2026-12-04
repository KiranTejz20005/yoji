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

describe('Files tab', () => {
  it('keeps an upload under a clean name and lists it with a link', async () => {
    const { t, raw } = await deployment();
    const storageId = await store(raw, '%PDF-1.4 hi', 'application/pdf');
    await t.action(api.library.add, { storageId, name: String.raw`C:\docs\ Spec  v2.pdf` });
    const { files, folders } = await t.query(api.library.list, {});
    expect(folders).toEqual([]);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ name: 'Spec v2.pdf', type: 'application/pdf', folderId: null, projectId: null });
    expect(files[0]!.size).toBeGreaterThan(0);
    expect(files[0]!.url).toBeTruthy();
  });

  it('refuses an empty file and a web page, and deletes what it refused', async () => {
    const { t, raw } = await deployment();
    const empty = await store(raw, '', 'application/pdf');
    await expect(t.action(api.library.add, { storageId: empty, name: 'a.pdf' })).rejects.toThrow(/empty/);
    expect(await has(raw, empty)).toBe(false);
    const page = await store(raw, '<script>1</script>', 'text/html');
    await expect(t.action(api.library.add, { storageId: page, name: 'a.html' })).rejects.toThrow(/can’t be/);
    expect(await has(raw, page)).toBe(false);
    expect((await t.query(api.library.list, {})).files).toEqual([]);
  });

  it('refuses a file named like a page a browser would run', async () => {
    const { t, raw } = await deployment();
    const storageId = await store(raw, '<svg/>', 'image/png');
    await expect(t.action(api.library.add, { storageId, name: 'logo.svg' })).rejects.toThrow(/can’t be/);
    expect(await has(raw, storageId)).toBe(false);
  });

  it('puts files in folders, moves them, and keeps them when a folder goes', async () => {
    const { t, raw } = await deployment();
    const folder = await t.mutation(api.library.createFolder, { name: '  Research   & Testing ' });
    const a = await store(raw, 'aaa', 'text/plain');
    await t.action(api.library.add, { storageId: a, name: 'a.txt', folderId: folder });
    let list = await t.query(api.library.list, {});
    expect(list.folders).toEqual([expect.objectContaining({ _id: folder, name: 'Research & Testing' })]);
    expect(list.files[0]!.folderId).toBe(folder);
    await t.mutation(api.library.renameFolder, { id: folder, name: 'Specs' });
    await t.mutation(api.library.moveFiles, { ids: [list.files[0]!._id], folderId: undefined });
    list = await t.query(api.library.list, {});
    expect(list.files[0]!.folderId).toBeNull();
    await t.mutation(api.library.moveFiles, { ids: [list.files[0]!._id], folderId: folder });
    await t.mutation(api.library.removeFolder, { id: folder });
    list = await t.query(api.library.list, {});
    expect(list.folders).toEqual([]);
    expect(list.files).toHaveLength(1);
    expect(list.files[0]!.folderId).toBeNull();
  });

  it('renames and deletes a file along with its bytes', async () => {
    const { t, raw } = await deployment();
    const storageId = await store(raw, 'hello', 'text/plain');
    await t.action(api.library.add, { storageId, name: 'old.txt' });
    const [file] = (await t.query(api.library.list, {})).files;
    await t.mutation(api.library.renameFile, { id: file!._id, name: 'new.txt' });
    expect((await t.query(api.library.list, {})).files[0]!.name).toBe('new.txt');
    expect(await t.mutation(api.library.removeFiles, { ids: [file!._id] })).toBe(1);
    expect(await has(raw, storageId)).toBe(false);
    expect((await t.query(api.library.list, {})).files).toEqual([]);
  });

  it('refuses a folder that is gone, without keeping the upload', async () => {
    const { t, raw } = await deployment();
    const folder = await t.mutation(api.library.createFolder, { name: 'Tmp' });
    await t.mutation(api.library.removeFolder, { id: folder });
    const storageId = await store(raw, 'x', 'text/plain');
    await expect(t.action(api.library.add, { storageId, name: 'x.txt', folderId: folder })).rejects.toThrow(/folder/);
    expect(await has(raw, storageId)).toBe(false);
  });

  it('answers only the owner', async () => {
    const { raw } = await deployment();
    await expect(raw.query(api.library.list, {})).rejects.toThrow();
  });
});
