// The Files tab: files kept beside your tasks, optionally in a folder and a project. The bytes live in Convex storage
// (uploaded through files:uploadUrl); a row here names them. Rules shared with the Mac are in src/shared/fileLibrary.ts.
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { internal } from './_generated/api';
import { internalMutation, type MutationCtx } from './_generated/server';
import { userAction, userMutation, userQuery } from './lib';
import { cleanFileName, cleanFolderName, uploadRefusal } from '../src/shared/fileLibrary';
import { mediaTypeOf } from '../src/shared/uploads';

export const libraryFileFields = {
  name: v.string(),
  storageId: v.id('_storage'),
  type: v.string(),
  size: v.number(),
  folderId: v.optional(v.id('fileFolders')),
  projectId: v.optional(v.id('projects')),
  createdAt: v.number(),
};

export const fileFolderFields = { name: v.string(), createdAt: v.number() };

/** Everything the Files tab draws: folders, and each file with the link its viewer and downloads use. */
export const list = userQuery({
  args: {},
  handler: async (ctx) => {
    const [folders, files] = await Promise.all([ctx.db.query('fileFolders').collect(), ctx.db.query('projectFiles').order('desc').collect()]);
    return {
      folders: folders.map((f) => ({ _id: f._id, name: f.name, createdAt: f.createdAt })).sort((a, b) => a.createdAt - b.createdAt),
      files: await Promise.all(
        files.map(async (f) => ({ _id: f._id, name: f.name, type: f.type, size: f.size, createdAt: f.createdAt, folderId: f.folderId ?? null, projectId: f.projectId ?? null, url: await ctx.storage.getUrl(f.storageId) })),
      ),
    };
  },
});

async function existing<T extends 'fileFolders' | 'projects'>(ctx: MutationCtx, id: Id<T> | undefined, what: string): Promise<void> {
  if (id && !(await ctx.db.get(id))) throw new ConvexError(`That ${what} isn’t there any more`);
}

/**
 * Keeps an upload, or answers why not and deletes the bytes. It answers instead of throwing because a mutation that
 * throws rolls back its own delete (the same reason files:claim does), so `add` below turns the answer into the error.
 */
export const keep = internalMutation({
  args: { storageId: v.id('_storage'), name: v.string(), folderId: v.optional(v.id('fileFolders')), projectId: v.optional(v.id('projects')) },
  handler: async (ctx, { storageId, name, folderId, projectId }): Promise<{ id: Id<'projectFiles'> } | { refused: string }> => {
    const stored = await ctx.db.system.get(storageId);
    if (!stored) return { refused: 'That upload isn’t there any more' };
    const clean = cleanFileName(name), type = stored.contentType || mediaTypeOf({ name: clean });
    const why = uploadRefusal({ name: clean, type, size: stored.size });
    const gone = (folderId && !(await ctx.db.get(folderId)) ? 'folder' : '') || (projectId && !(await ctx.db.get(projectId)) ? 'project' : '');
    if (why || gone) {
      await ctx.storage.delete(storageId);
      return { refused: why ?? `That ${gone} isn’t there any more` };
    }
    const id = await ctx.db.insert('projectFiles', { name: clean, storageId, type, size: stored.size, ...(folderId ? { folderId } : {}), ...(projectId ? { projectId } : {}), createdAt: Date.now() });
    return { id };
  },
});

/** Keeps an upload the app just sent to files:uploadUrl. The limits are checked on what storage holds, never on what the app claimed. */
export const add = userAction({
  args: { storageId: v.id('_storage'), name: v.string(), folderId: v.optional(v.id('fileFolders')), projectId: v.optional(v.id('projects')) },
  handler: async (ctx, args): Promise<Id<'projectFiles'>> => {
    const r = await ctx.runMutation(internal.library.keep, args);
    if ('refused' in r) throw new ConvexError(r.refused);
    return r.id;
  },
});

export const renameFile = userMutation({
  args: { id: v.id('projectFiles'), name: v.string() },
  handler: async (ctx, { id, name }): Promise<void> => {
    if (!(await ctx.db.get(id))) throw new ConvexError('That file isn’t there any more');
    await ctx.db.patch(id, { name: cleanFileName(name) });
  },
});

/** Moves files into a folder, or out to the top level when `folderId` is left out. */
export const moveFiles = userMutation({
  args: { ids: v.array(v.id('projectFiles')), folderId: v.optional(v.id('fileFolders')) },
  handler: async (ctx, { ids, folderId }): Promise<void> => {
    await existing(ctx, folderId, 'folder');
    for (const id of ids.slice(0, 200)) {
      const f = await ctx.db.get(id);
      if (!f) continue;
      await ctx.db.patch(id, { folderId });
    }
  },
});

/** Deletes files and their bytes. */
export const removeFiles = userMutation({
  args: { ids: v.array(v.id('projectFiles')) },
  handler: async (ctx, { ids }): Promise<number> => {
    let n = 0;
    for (const id of ids.slice(0, 200)) {
      const f: Doc<'projectFiles'> | null = await ctx.db.get(id);
      if (!f) continue;
      await ctx.db.delete(id);
      await ctx.storage.delete(f.storageId);
      n++;
    }
    return n;
  },
});

export const createFolder = userMutation({
  args: { name: v.string() },
  handler: async (ctx, { name }): Promise<Id<'fileFolders'>> => ctx.db.insert('fileFolders', { name: cleanFolderName(name), createdAt: Date.now() }),
});

export const renameFolder = userMutation({
  args: { id: v.id('fileFolders'), name: v.string() },
  handler: async (ctx, { id, name }): Promise<void> => {
    if (!(await ctx.db.get(id))) throw new ConvexError('That folder isn’t there any more');
    await ctx.db.patch(id, { name: cleanFolderName(name) });
  },
});

/** Deletes a folder. Its files are kept, back at the top level. */
export const removeFolder = userMutation({
  args: { id: v.id('fileFolders') },
  handler: async (ctx, { id }): Promise<void> => {
    for (const f of await ctx.db.query('projectFiles').withIndex('by_folder', (q) => q.eq('folderId', id)).collect()) await ctx.db.patch(f._id, { folderId: undefined });
    await ctx.db.delete(id);
  },
});
