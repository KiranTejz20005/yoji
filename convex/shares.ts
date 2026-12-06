// Shared links for documents: a document gets one unguessable address anyone with it can open, served by the /share route
// in http.ts, until the owner stops sharing or it expires. A link is view-only unless the owner turns on editing, which
// is only possible for a document Markdown can hold (src/shared/sharedEdit.ts). The address is 32 random bytes, so it
// can't be worked out from the document, and sharing again after stopping makes a new one.
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { internalQuery, type MutationCtx } from './_generated/server';
import { userMutation, userQuery } from './lib';
import { editBlocker } from '../src/shared/sharedEdit';

const mode = v.union(v.literal('view'), v.literal('edit'));
export type ShareMode = 'view' | 'edit';

export const shareFields = {
  documentId: v.id('documents'),
  token: v.string(),
  createdAt: v.number(),
  /** When the link stops working; unset for never. */
  expiresAt: v.optional(v.number()),
  /** Unset is view-only, as links were before editing existed. */
  mode: v.optional(mode),
  /** The last edit made through the link, so edits are paced. */
  editedAt: v.optional(v.number()),
};

const hex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
export const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
/** The furthest out an expiry can be set. */
export const MAX_EXPIRY_MS = 5 * 365 * 86400e3;

export const shareModeOf = (s: { mode?: ShareMode }): ShareMode => s.mode ?? 'view';
/** Whether a link still works: it has no expiry, or the expiry hasn't come. */
export const shareLive = (s: { expiresAt?: number }, now = Date.now()): boolean => s.expiresAt === undefined || s.expiresAt > now;

const shaped = (s: Doc<'documentShares'>, now = Date.now()) => ({ token: s.token, createdAt: s.createdAt, expiresAt: s.expiresAt ?? null, mode: shareModeOf(s), expired: !shareLive(s, now) });

function checkExpiry(expiresAt: number | null | undefined, now: number): void {
  if (expiresAt === null || expiresAt === undefined) return;
  if (!Number.isFinite(expiresAt) || expiresAt <= now) throw new ConvexError('Pick an expiry that hasn’t passed');
  if (expiresAt > now + MAX_EXPIRY_MS) throw new ConvexError('A link can last five years at most');
}

async function checkEditable(ctx: { db: MutationCtx['db'] }, documentId: Id<'documents'>): Promise<void> {
  const doc = await ctx.db.get(documentId);
  if (!doc) throw new ConvexError('This document no longer exists');
  const blocker = editBlocker(doc.content);
  if (blocker) throw new ConvexError(blocker);
}

/** Stops sharing a document: its link stops working at once. */
export async function removeShares(ctx: MutationCtx, documentId: Id<'documents'>): Promise<void> {
  for (const share of await ctx.db.query('documentShares').withIndex('by_document', (q) => q.eq('documentId', documentId)).collect()) await ctx.db.delete(share._id);
}

/** The document's shared link, or null when it isn't shared. */
export const status = userQuery({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const did = ctx.db.normalizeId('documents', id);
    if (!did) return null;
    const share = await ctx.db.query('documentShares').withIndex('by_document', (q) => q.eq('documentId', did)).first();
    return share ? shaped(share) : null;
  },
});

/** Everything shared, newest first, with each document's title. */
export const list = userQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now(), out = [];
    for (const share of await ctx.db.query('documentShares').order('desc').take(500)) {
      const doc = await ctx.db.get(share.documentId);
      if (doc) out.push({ documentId: share.documentId as string, title: doc.title, ...shaped(share, now) });
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  },
});

/** Shares the document: its existing link (settings unchanged; use update), or a new one with this expiry and mode. */
export const create = userMutation({
  args: { id: v.string(), expiresAt: v.optional(v.number()), mode: v.optional(mode) },
  handler: async (ctx, { id, expiresAt, mode: want }) => {
    const did = ctx.db.normalizeId('documents', id);
    if (!did || !(await ctx.db.get(did))) throw new ConvexError('This document no longer exists');
    const existing = await ctx.db.query('documentShares').withIndex('by_document', (q) => q.eq('documentId', did)).first();
    if (existing) return shaped(existing);
    const now = Date.now();
    checkExpiry(expiresAt, now);
    if (want === 'edit') await checkEditable(ctx, did);
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const row = { documentId: did, token, createdAt: now, ...(expiresAt !== undefined ? { expiresAt } : {}), ...(want === 'edit' ? { mode: 'edit' as const } : {}) };
    await ctx.db.insert('documentShares', row);
    return shaped({ ...row, _id: '' as Id<'documentShares'>, _creationTime: now });
  },
});

/** Changes a link's expiry (null for never) or mode, keeping its address. Turning editing on is refused for a document Markdown can't hold. */
export const update = userMutation({
  args: { id: v.string(), expiresAt: v.optional(v.union(v.number(), v.null())), mode: v.optional(mode) },
  handler: async (ctx, { id, expiresAt, mode: want }) => {
    const did = ctx.db.normalizeId('documents', id);
    const share = did && (await ctx.db.query('documentShares').withIndex('by_document', (q) => q.eq('documentId', did)).first());
    if (!share || !did) throw new ConvexError('This document isn’t shared');
    const now = Date.now();
    checkExpiry(expiresAt, now);
    if (want === 'edit' && shareModeOf(share) !== 'edit') await checkEditable(ctx, did);
    const patch: Partial<Doc<'documentShares'>> = {};
    if (expiresAt !== undefined) patch.expiresAt = expiresAt ?? undefined;
    if (want !== undefined) patch.mode = want === 'edit' ? 'edit' : undefined;
    await ctx.db.patch(share._id, patch);
    return shaped({ ...share, ...patch }, now);
  },
});

/** Stops sharing: the link stops working. */
export const revoke = userMutation({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const did = ctx.db.normalizeId('documents', id);
    if (did) await removeShares(ctx, did);
    return null;
  },
});

/** What a shared link shows: the document as it is now, or null when the link is wrong, expired or sharing stopped. For http.ts only. */
export const resolve = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!TOKEN_PATTERN.test(token)) return null;
    const share = await ctx.db.query('documentShares').withIndex('by_token', (q) => q.eq('token', token)).first();
    if (!share || !shareLive(share)) return null;
    const document = await ctx.db.get(share.documentId);
    return document ? { title: document.title, content: document.content, updatedAt: document.updatedAt, revision: document.revision, mode: shareModeOf(share), expiresAt: share.expiresAt ?? null } : null;
  },
});
