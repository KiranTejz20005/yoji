// The job tracker: hiring posts you saved (the recruiter's address, the post's link and its text) and how far each
// application got. Rules in src/shared/jobs.ts.
import { ConvexError, v } from 'convex/values';
import { userMutation, userQuery } from './lib';
import { cleanUrl, JOB_LINE_MAX, JOB_TEXT_MAX, JOBS_MAX } from '../src/shared/jobs';

const status = v.union(v.literal('todo'), v.literal('applied'), v.literal('interview'), v.literal('offer'), v.literal('rejected'));
export const jobFields = {
  role: v.string(), company: v.string(), email: v.string(), url: v.string(), description: v.string(), notes: v.string(),
  status, appliedAt: v.optional(v.number()), followedUpAt: v.optional(v.number()), createdAt: v.number(),
};

type Text = { role?: string; company?: string; email?: string; url?: string; description?: string; notes?: string };

/** Trims and checks whichever text fields are given. */
function checked({ role, company, email, url, description, notes }: Text): Text {
  const out: Text = {};
  for (const [key, value] of Object.entries({ role, company, email }) as ['role' | 'company' | 'email', string | undefined][]) {
    if (value === undefined) continue;
    if (value.trim().length > JOB_LINE_MAX) throw new ConvexError(`Keep that under ${JOB_LINE_MAX} characters`);
    out[key] = value.trim();
  }
  for (const [key, value] of Object.entries({ description, notes }) as ['description' | 'notes', string | undefined][]) {
    if (value === undefined) continue;
    if (value.length > JOB_TEXT_MAX) throw new ConvexError(`Keep that under ${JOB_TEXT_MAX} characters`);
    out[key] = value.trim();
  }
  if (url !== undefined) {
    out.url = url.trim() ? cleanUrl(url) : '';
    if (url.trim() && !out.url) throw new ConvexError('That link isn’t a web address');
  }
  return out;
}

const text = { role: v.optional(v.string()), company: v.optional(v.string()), email: v.optional(v.string()), url: v.optional(v.string()), description: v.optional(v.string()), notes: v.optional(v.string()) };

/** Every saved job, newest first. */
export const list = userQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query('jobs').order('desc').take(JOBS_MAX)).map(({ _creationTime, ...job }) => job),
});

export const add = userMutation({
  args: text,
  handler: async (ctx, args) => {
    const job = { role: '', company: '', email: '', url: '', description: '', notes: '', ...checked(args) };
    if (!job.role && !job.company && !job.email && !job.url && !job.description) throw new ConvexError('Paste a post, an address or a link first');
    if ((await ctx.db.query('jobs').take(JOBS_MAX)).length >= JOBS_MAX) throw new ConvexError(`You can keep ${JOBS_MAX} jobs. Delete one to add another`);
    return ctx.db.insert('jobs', { ...job, status: 'todo', createdAt: Date.now() });
  },
});

/**
 * Saves whichever fields are given. Leaving "todo" stamps when you applied and going back clears it;
 * `followedUp` records that you just wrote to them again.
 */
export const update = userMutation({
  args: { id: v.id('jobs'), ...text, status: v.optional(status), followedUp: v.optional(v.boolean()) },
  handler: async (ctx, { id, status: next, followedUp, ...fields }): Promise<void> => {
    const job = await ctx.db.get(id);
    if (!job) throw new ConvexError('That job isn’t there any more');
    const stage =
      next === undefined ? {}
      : next === 'todo' ? { status: next, appliedAt: undefined, followedUpAt: undefined }
      : { status: next, appliedAt: job.appliedAt ?? Date.now() };
    await ctx.db.patch(id, { ...checked(fields), ...stage, ...(followedUp ? { followedUpAt: Date.now() } : {}) });
  },
});

export const remove = userMutation({
  args: { id: v.id('jobs') },
  handler: async (ctx, { id }): Promise<void> => {
    if (await ctx.db.get(id)) await ctx.db.delete(id);
  },
});
