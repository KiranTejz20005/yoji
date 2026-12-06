// The Links tab (the Resources page): web links pasted in, each filed in a folder by what it is useful for. The rules
// (what a link is, its folder, its title, folder colours) are in src/shared/linkLibrary.ts, shared with the Mac.
// Built-in folders are not rows: a row in linkFolders only records a rename or colour for one, or a folder you made.
import { ConvexError, v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery } from './_generated/server';
import { userMutation, userQuery } from './lib';
import type { MutationCtx } from './_generated/server';
import { dropComments } from './resources';
import { isPublicUrl, parseMeta } from '../src/shared/linkMeta';
import { categorize, cleanLinkFolderName, CUSTOM_FOLDERS_MAX, extractUrls, isCategory, isFolderColor, titleFor } from '../src/shared/linkLibrary';

export const resourceLinkFields = { url: v.string(), title: v.string(), category: v.string(), createdAt: v.number(), icon: v.optional(v.string()), description: v.optional(v.string()), checkedAt: v.optional(v.number()), guessed: v.optional(v.string()) };
export const linkFolderFields = { key: v.string(), name: v.optional(v.string()), color: v.optional(v.string()), custom: v.boolean(), createdAt: v.number() };

export const list = userQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query('resourceLinks').order('desc').collect()).map((l) => ({ _id: l._id, url: l.url, title: l.title, category: l.category, createdAt: l.createdAt, icon: l.icon ?? null, description: l.description ?? null, checked: l.checkedAt !== undefined })),
});

/** The renames, colours and folders you made. */
export const folders = userQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query('linkFolders').collect()).map((f) => ({ key: f.key, name: f.name ?? null, color: f.color ?? null, custom: f.custom, createdAt: f.createdAt })),
});

const rowOf = (ctx: MutationCtx, key: string): Promise<Doc<'linkFolders'> | null> => ctx.db.query('linkFolders').withIndex('by_key', (q) => q.eq('key', key)).unique();

async function folderExists(ctx: MutationCtx, key: string): Promise<boolean> {
  return isCategory(key) || !!(await rowOf(ctx, key));
}

/** Files every link found in pasted text, skipping ones already kept. Answers how many were new and how many were already there. */
export const addFromText = userMutation({
  args: { text: v.string(), folder: v.optional(v.string()) },
  handler: async (ctx, { text, folder }): Promise<{ added: number; duplicates: number }> => {
    const urls = extractUrls(text.slice(0, 200_000));
    if (!urls.length) throw new ConvexError('No links found in that text');
    if (folder && !(await folderExists(ctx, folder))) throw new ConvexError('That folder isn’t there any more');
    const have = new Set((await ctx.db.query('resourceLinks').collect()).map((l) => l.url));
    let added = 0;
    const now = Date.now();
    for (const url of urls) {
      if (have.has(url)) continue;
      const title = titleFor(url);
      const id = await ctx.db.insert('resourceLinks', { url, title, guessed: title, category: folder ?? categorize(url), createdAt: now + added });
      await ctx.scheduler.runAfter(0, internal.links.enrich, { id });
      have.add(url);
      added++;
    }
    return { added, duplicates: urls.length - added };
  },
});

export const setCategory = userMutation({
  args: { ids: v.array(v.id('resourceLinks')), category: v.string() },
  handler: async (ctx, { ids, category }): Promise<void> => {
    if (!(await folderExists(ctx, category))) throw new ConvexError('That folder isn’t there any more');
    for (const id of ids.slice(0, 200)) if (await ctx.db.get(id)) await ctx.db.patch(id, { category });
  },
});

export const rename = userMutation({
  args: { id: v.id('resourceLinks'), title: v.string() },
  handler: async (ctx, { id, title }): Promise<void> => {
    if (!(await ctx.db.get(id))) throw new ConvexError('That link isn’t there any more');
    await ctx.db.patch(id, { title: title.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200) || 'Untitled link' });
  },
});

export const remove = userMutation({
  args: { ids: v.array(v.id('resourceLinks')) },
  handler: async (ctx, { ids }): Promise<void> => {
    for (const id of ids.slice(0, 200)) {
      if (!(await ctx.db.get(id))) continue;
      await dropComments(ctx, 'link', id);
      await ctx.db.delete(id);
    }
  },
});

/**
 * Makes a folder of your own (leave `key` out), or saves a new name or colour for a folder. An empty name on a built-in
 * folder puts its own name back.
 */
export const saveFolder = userMutation({
  args: { folder: v.optional(v.string()), name: v.optional(v.string()), color: v.optional(v.string()) },
  handler: async (ctx, { folder: key, name, color }): Promise<string> => {
    if (color !== undefined && !isFolderColor(color)) throw new ConvexError('That isn’t one of the folder colours');
    const clean = name === undefined ? undefined : cleanLinkFolderName(name);
    if (!key) {
      if (!clean) throw new ConvexError('A folder needs a name');
      if ((await ctx.db.query('linkFolders').collect()).filter((f) => f.custom).length >= CUSTOM_FOLDERS_MAX) throw new ConvexError('That’s the most folders you can make');
      const made = `c_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      await ctx.db.insert('linkFolders', { key: made, name: clean, ...(color ? { color } : {}), custom: true, createdAt: Date.now() });
      return made;
    }
    const row = await rowOf(ctx, key);
    if (!row && !isCategory(key)) throw new ConvexError('That folder isn’t there any more');
    if (row?.custom && name !== undefined && !clean) throw new ConvexError('A folder needs a name');
    const patch = { ...(clean !== undefined ? { name: clean || undefined } : {}), ...(color !== undefined ? { color } : {}) };
    if (row) await ctx.db.patch(row._id, patch);
    else await ctx.db.insert('linkFolders', { key, custom: false, createdAt: Date.now(), ...patch });
    return key;
  },
});

/** Deletes a folder you made. Its links, files and notes are kept, moved to Everything else. Built-in folders can't be deleted. */
export const removeFolder = userMutation({
  args: { folder: v.string() },
  handler: async (ctx, { folder: key }): Promise<void> => {
    const row = await rowOf(ctx, key);
    if (!row || !row.custom) throw new ConvexError('Only folders you made can be deleted');
    for (const l of await ctx.db.query('resourceLinks').collect()) if (l.category === key) await ctx.db.patch(l._id, { category: 'other' });
    for (const f of await ctx.db.query('resourceFiles').withIndex('by_folder', (q) => q.eq('folder', key)).collect()) await ctx.db.patch(f._id, { folder: 'other' });
    for (const n of await ctx.db.query('resourceNotes').withIndex('by_folder', (q) => q.eq('folder', key)).collect()) await ctx.db.patch(n._id, { folder: 'other' });
    await ctx.db.delete(row._id);
  },
});

const FETCH_MS = 7000;
const MAX_BYTES = 300_000;

/** The first part of a public page's HTML, following up to four redirects that stay on public addresses. Null if it can't be read. */
async function readPage(start: string): Promise<{ html: string; url: string } | null> {
  let url = start;
  for (let hop = 0; hop < 5; hop++) {
    if (!isPublicUrl(url)) return null;
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(FETCH_MS), headers: { 'user-agent': 'Mozilla/5.0 (compatible; yoji-link-preview)', accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'accept-language': 'en' } });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      if (!next) return null;
      url = new URL(next, url).href;
      continue;
    }
    if (!res.ok || !/html|xml/i.test(res.headers.get('content-type') ?? 'html') || !res.body) return null;
    const reader = res.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: false });
    let html = '', bytes = 0;
    while (bytes < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      html += decoder.decode(value, { stream: true });
      if (/<\/head>/i.test(html)) break;
    }
    void reader.cancel().catch(() => undefined);
    return { html, url };
  }
  return null;
}

/** Reads a link's page for its real title, description and icon. A page that can't be read keeps the guess and the site's icon. */
export const enrich = internalAction({
  args: { id: v.id('resourceLinks') },
  handler: async (ctx, { id }): Promise<void> => {
    const link = await ctx.runQuery(internal.links.one, { id });
    if (!link) return;
    let meta: { title?: string; description?: string; icon?: string } = {};
    try {
      const page = await readPage(link.url);
      if (page) meta = parseMeta(page.html, page.url);
    } catch {
      // unreachable, slow or refused: keep what we have
    }
    if (!meta.icon && isPublicUrl(link.url)) meta.icon = new URL('/favicon.ico', link.url).href;
    await ctx.runMutation(internal.links.applyMeta, { id, ...meta });
  },
});

export const one = internalQuery({
  args: { id: v.id('resourceLinks') },
  handler: async (ctx, { id }) => {
    const l = await ctx.db.get(id);
    return l ? { url: l.url } : null;
  },
});

/** Saves what the page said. The title only replaces the guess, never a name you gave the link yourself. */
export const applyMeta = internalMutation({
  args: { id: v.id('resourceLinks'), title: v.optional(v.string()), description: v.optional(v.string()), icon: v.optional(v.string()) },
  handler: async (ctx, { id, title, description, icon }): Promise<void> => {
    const l = await ctx.db.get(id);
    if (!l) return;
    await ctx.db.patch(id, {
      checkedAt: Date.now(),
      ...(title && (l.guessed === undefined || l.title === l.guessed) ? { title } : {}),
      ...(description ? { description } : {}),
      ...(icon ? { icon } : {}),
    });
  },
});

/** Reads the pages of links that haven't been read yet (links kept before this existed, or whose read didn't finish). */
export const refresh = userMutation({
  args: { ids: v.optional(v.array(v.id('resourceLinks'))) },
  handler: async (ctx, { ids }): Promise<number> => {
    const rows = ids ? (await Promise.all(ids.slice(0, 50).map((i) => ctx.db.get(i)))).filter((l) => l !== null) : (await ctx.db.query('resourceLinks').collect()).filter((l) => l.checkedAt === undefined).slice(0, 50);
    for (const l of rows) {
      if (!l.guessed) await ctx.db.patch(l._id, { guessed: l.title });
      await ctx.scheduler.runAfter(0, internal.links.enrich, { id: l._id });
    }
    return rows.length;
  },
});
