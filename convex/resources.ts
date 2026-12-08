// The Resources page's files, notes and comments. A folder (see convex/links.ts) holds links, files you upload and notes
// you write; any of them can carry comments. Rules for names and limits are shared with the Files tab (src/shared/fileLibrary.ts).
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { internal } from './_generated/api';
import { internalMutation, type MutationCtx } from './_generated/server';
import { userAction, userMutation, userQuery } from './lib';
import { cleanFileName, uploadRefusal } from '../src/shared/fileLibrary';
import { documentText, documentTitle, EMPTY_DOCUMENT, parseDocument } from '../src/shared/documentContent';
import { applyProgress, cleanComment, cleanNoteTitle, cleanTags, isCategory, NOTE_MAX, type ProgressStatus } from '../src/shared/linkLibrary';
import { mediaTypeOf } from '../src/shared/uploads';

export const resourceFileFields = { folder: v.string(), name: v.string(), storageId: v.id('_storage'), type: v.string(), size: v.number(), createdAt: v.number() };
/** A note is a rich document kept on this page only (never in Documents). `body` is its plain text for search; notes from before rich text have no `content`. */
export const resourceNoteFields = { folder: v.string(), title: v.string(), body: v.string(), content: v.optional(v.string()), revision: v.optional(v.number()), createdAt: v.number(), updatedAt: v.number() };
export const resourceCommentFields = { kind: v.union(v.literal('link'), v.literal('file'), v.literal('note')), itemId: v.string(), text: v.string(), createdAt: v.number(), editedAt: v.optional(v.number()) };

/** Tags and a hand-set progress for one link, file or note. A row exists only while something is set. */
export const resourceMetaFields = { kind: v.union(v.literal('link'), v.literal('file'), v.literal('note')), itemId: v.string(), tags: v.array(v.string()), status: v.union(v.literal('todo'), v.literal('doing'), v.literal('done')), percent: v.number() };

async function folderExists(ctx: MutationCtx, key: string): Promise<boolean> {
  return isCategory(key) || !!(await ctx.db.query('linkFolders').withIndex('by_key', (q) => q.eq('key', key)).unique());
}
/** A note saved as plain text, as a document of paragraphs. */
const legacyContent = (body: string): string => (body ? JSON.stringify({ type: 'doc', content: body.split('\n').map((line) => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' })) }) : EMPTY_DOCUMENT);
/** Checks a note's title and content the way Documents does, answering in words the page can show. */
function checked(title: string, content: string): string {
  try {
    parseDocument(content);
    return documentTitle(title);
  } catch (e) {
    throw new ConvexError(e instanceof Error ? e.message : 'That note isn’t valid');
  }
}
const gone = (what: string) => new ConvexError(`That ${what} isn’t there any more`);

/** Deletes every comment, and the tags and progress, of an item. */
export async function dropComments(ctx: MutationCtx, kind: 'link' | 'file' | 'note', itemId: string): Promise<void> {
  for (const m of await ctx.db.query('resourceMeta').withIndex('by_item', (q) => q.eq('kind', kind).eq('itemId', itemId)).collect()) await ctx.db.delete(m._id);
  for (const c of await ctx.db.query('resourceComments').withIndex('by_item', (q) => q.eq('kind', kind).eq('itemId', itemId)).collect()) await ctx.db.delete(c._id);
}

/** Files, each with the link its viewer and downloads use. Shaped like the Files tab's rows so the same viewer opens them. */
export const files = userQuery({
  args: {},
  handler: async (ctx) =>
    Promise.all(
      (await ctx.db.query('resourceFiles').order('desc').collect()).map(async (f) => ({ _id: f._id, folder: f.folder, name: f.name, type: f.type, size: f.size, createdAt: f.createdAt, folderId: null, projectId: null, url: await ctx.storage.getUrl(f.storageId) })),
    ),
});

export const notes = userQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query('resourceNotes').order('desc').collect()).map((n) => ({ _id: n._id, folder: n.folder, title: n.title, body: n.body, content: n.content ?? legacyContent(n.body), revision: n.revision ?? 0, createdAt: n.createdAt, updatedAt: n.updatedAt })),
});

export const comments = userQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query('resourceComments').collect()).map((c) => ({ _id: c._id, kind: c.kind, itemId: c.itemId, text: c.text, createdAt: c.createdAt, editedAt: c.editedAt ?? null })),
});

export const meta = userQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query('resourceMeta').collect()).map((m) => ({ _id: m._id, kind: m.kind, itemId: m.itemId, tags: m.tags, status: m.status, percent: m.percent })),
});

/** Sets an item's tags and/or progress. Anything not given stays; an item with no tags and no progress has no row. */
export const setMeta = userMutation({
  args: { kind: v.union(v.literal('link'), v.literal('file'), v.literal('note')), itemId: v.string(), tags: v.optional(v.array(v.string())), status: v.optional(v.union(v.literal('todo'), v.literal('doing'), v.literal('done'))), percent: v.optional(v.number()) },
  handler: async (ctx, { kind, itemId, tags, status, percent }): Promise<void> => {
    const exists = kind === 'link' ? await ctx.db.get(itemId as Id<'resourceLinks'>) : kind === 'file' ? await ctx.db.get(itemId as Id<'resourceFiles'>) : await ctx.db.get(itemId as Id<'resourceNotes'>);
    if (!exists) throw gone(kind);
    const row = await ctx.db.query('resourceMeta').withIndex('by_item', (q) => q.eq('kind', kind).eq('itemId', itemId)).unique();
    const progress = applyProgress({ status: (row?.status ?? 'todo') as ProgressStatus, percent: row?.percent ?? 0 }, { status, percent });
    const next = { kind, itemId, tags: tags ? cleanTags(tags) : (row?.tags ?? []), ...progress };
    const empty = !next.tags.length && next.status === 'todo' && next.percent === 0;
    if (row) await (empty ? ctx.db.delete(row._id) : ctx.db.replace(row._id, next));
    else if (!empty) await ctx.db.insert('resourceMeta', next);
  },
});

/** Keeps an upload, or answers why not and deletes the bytes (a throwing mutation would roll back its own delete). */
export const keepFile = internalMutation({
  args: { storageId: v.id('_storage'), name: v.string(), folder: v.string() },
  handler: async (ctx, { storageId, name, folder }): Promise<{ id: Id<'resourceFiles'> } | { refused: string }> => {
    const stored = await ctx.db.system.get(storageId);
    if (!stored) return { refused: 'That upload isn’t there any more' };
    const clean = cleanFileName(name), type = stored.contentType || mediaTypeOf({ name: clean });
    const why = uploadRefusal({ name: clean, type, size: stored.size });
    const missing = !(await folderExists(ctx, folder));
    if (why || missing) {
      await ctx.storage.delete(storageId);
      return { refused: why ?? 'That folder isn’t there any more' };
    }
    return { id: await ctx.db.insert('resourceFiles', { folder, name: clean, storageId, type, size: stored.size, createdAt: Date.now() }) };
  },
});

/** Keeps a file the app just sent to files:uploadUrl in a folder. */
export const addFile = userAction({
  args: { storageId: v.id('_storage'), name: v.string(), folder: v.string() },
  handler: async (ctx, args): Promise<Id<'resourceFiles'>> => {
    const r = await ctx.runMutation(internal.resources.keepFile, args);
    if ('refused' in r) throw new ConvexError(r.refused);
    return r.id;
  },
});

export const renameFile = userMutation({
  args: { id: v.id('resourceFiles'), name: v.string() },
  handler: async (ctx, { id, name }): Promise<void> => {
    if (!(await ctx.db.get(id))) throw gone('file');
    await ctx.db.patch(id, { name: cleanFileName(name) });
  },
});

export const removeFile = userMutation({
  args: { id: v.id('resourceFiles') },
  handler: async (ctx, { id }): Promise<void> => {
    const f: Doc<'resourceFiles'> | null = await ctx.db.get(id);
    if (!f) return;
    await dropComments(ctx, 'file', id);
    await ctx.db.delete(id);
    await ctx.storage.delete(f.storageId);
  },
});

/** Makes a note in a folder, empty unless `content` (a document) is given. Titled "Untitled note" unless given a title. */
export const createNote = userMutation({
  args: { folder: v.string(), title: v.optional(v.string()), content: v.optional(v.string()) },
  handler: async (ctx, { folder, title, content }): Promise<Id<'resourceNotes'>> => {
    if (!(await folderExists(ctx, folder))) throw gone('folder');
    const doc = content ?? EMPTY_DOCUMENT, now = Date.now();
    const clean = checked(cleanNoteTitle(title ?? ''), doc);
    return ctx.db.insert('resourceNotes', { folder, title: clean, body: documentText(doc, NOTE_MAX), content: doc, revision: 0, createdAt: now, updatedAt: now });
  },
});

/** Saves a note from the editor. `revision` is the one the editor started from; another window's save in between is refused, as in Documents. */
export const updateNote = userMutation({
  args: { id: v.id('resourceNotes'), title: v.string(), content: v.string(), revision: v.number() },
  handler: async (ctx, { id, title, content, revision }): Promise<{ revision: number; updatedAt: number }> => {
    const note = await ctx.db.get(id);
    if (!note) throw gone('note');
    if ((note.revision ?? 0) !== revision) throw new ConvexError('This note changed in another window. Reload to see the latest version.');
    const clean = checked(title, content), next = revision + 1, updatedAt = Math.max(Date.now(), note.updatedAt + 1);
    await ctx.db.patch(id, { title: clean, content, body: documentText(content, NOTE_MAX), revision: next, updatedAt });
    return { revision: next, updatedAt };
  },
});

/** Renames a note from its card. */
export const saveNote = userMutation({
  args: { id: v.id('resourceNotes'), title: v.string() },
  handler: async (ctx, { id, title }): Promise<void> => {
    const note = await ctx.db.get(id);
    if (!note) throw gone('note');
    await ctx.db.patch(id, { title: cleanNoteTitle(title), content: note.content ?? legacyContent(note.body), revision: (note.revision ?? 0) + 1, updatedAt: Math.max(Date.now(), note.updatedAt + 1) });
  },
});

export const removeNote = userMutation({
  args: { id: v.id('resourceNotes') },
  handler: async (ctx, { id }): Promise<void> => {
    if (!(await ctx.db.get(id))) return;
    await dropComments(ctx, 'note', id);
    await ctx.db.delete(id);
  },
});

/** Moves a file or note to another folder. */
export const moveItem = userMutation({
  args: { kind: v.union(v.literal('file'), v.literal('note')), id: v.string(), folder: v.string() },
  handler: async (ctx, { kind, id, folder }): Promise<void> => {
    if (!(await folderExists(ctx, folder))) throw gone('folder');
    const doc = kind === 'file' ? await ctx.db.get(id as Id<'resourceFiles'>) : await ctx.db.get(id as Id<'resourceNotes'>);
    if (!doc) throw gone(kind);
    await ctx.db.patch(doc._id, { folder });
  },
});

export const addComment = userMutation({
  args: { kind: v.union(v.literal('link'), v.literal('file'), v.literal('note')), itemId: v.string(), text: v.string() },
  handler: async (ctx, { kind, itemId, text }): Promise<void> => {
    const clean = cleanComment(text);
    if (!clean) throw new ConvexError('Write something first');
    const exists = kind === 'link' ? await ctx.db.get(itemId as Id<'resourceLinks'>) : kind === 'file' ? await ctx.db.get(itemId as Id<'resourceFiles'>) : await ctx.db.get(itemId as Id<'resourceNotes'>);
    if (!exists) throw gone(kind);
    await ctx.db.insert('resourceComments', { kind, itemId, text: clean, createdAt: Date.now() });
  },
});

export const editComment = userMutation({
  args: { id: v.id('resourceComments'), text: v.string() },
  handler: async (ctx, { id, text }): Promise<void> => {
    const clean = cleanComment(text);
    if (!clean) throw new ConvexError('Write something first');
    if (!(await ctx.db.get(id))) throw gone('comment');
    await ctx.db.patch(id, { text: clean, editedAt: Date.now() });
  },
});

export const removeComment = userMutation({
  args: { id: v.id('resourceComments') },
  handler: async (ctx, { id }): Promise<void> => {
    if (await ctx.db.get(id)) await ctx.db.delete(id);
  },
});
