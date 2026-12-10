// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';
import { followUpDue, mailtoFor, readPost } from '../src/shared/jobs';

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

describe('reading a hiring post', () => {
  it('finds the address, the LinkedIn link, the role and the company', () => {
    const post = 'We are hiring!\nRole: Frontend Developer (React)\nSend your CV to careers@acme.example.\nPost: https://www.linkedin.com/posts/abc-123';
    expect(readPost(post)).toEqual({ email: 'careers@acme.example', url: 'https://www.linkedin.com/posts/abc-123', role: 'Frontend Developer', company: 'Acme' });
  });

  it('reads hidden addresses and does not take a free mail host for a company', () => {
    expect(readPost('Hiring: Backend Engineer at our startup. Mail jobs [at] gmail [dot] com lnkd.in/xyz')).toEqual({ email: 'jobs@gmail.com', url: 'https://lnkd.in/xyz', role: 'Backend Engineer', company: '' });
  });

  it('says nothing when there is nothing', () => {
    expect(readPost('hello')).toEqual({ email: '', url: '', role: '', company: '' });
  });

  it('asks for a follow-up after a week of silence, and fills the mail subject', () => {
    const day = 86_400_000, now = Date.now();
    expect(followUpDue({ status: 'applied', appliedAt: now - 8 * day }, now)).toBe(true);
    expect(followUpDue({ status: 'applied', appliedAt: now - 8 * day, followedUpAt: now - day }, now)).toBe(false);
    expect(followUpDue({ status: 'interview', appliedAt: now - 8 * day }, now)).toBe(false);
    expect(mailtoFor('hr@acme.example', 'QA Engineer')).toBe('mailto:hr@acme.example?subject=Application%20for%20QA%20Engineer');
  });
});

describe('jobs', () => {
  it('saves a job, marks it applied and not applied, and deletes it', async () => {
    const { t } = await deployment();
    const id = await t.mutation(api.jobs.add, { email: ' hr@acme.example ', url: 'linkedin.com/posts/1' });
    const read = async () => (await t.query(api.jobs.list, {}))[0];
    expect(await read()).toMatchObject({ _id: id, email: 'hr@acme.example', url: 'https://linkedin.com/posts/1', status: 'todo' });

    await t.mutation(api.jobs.update, { id, status: 'applied' });
    const { appliedAt } = await read();
    expect(appliedAt).toBeTypeOf('number');
    await t.mutation(api.jobs.update, { id, status: 'interview' });
    expect((await read()).appliedAt).toBe(appliedAt);
    await t.mutation(api.jobs.update, { id, status: 'todo' });
    expect((await read()).appliedAt).toBeUndefined();

    await t.mutation(api.jobs.remove, { id });
    expect(await t.query(api.jobs.list, {})).toEqual([]);
  });

  it('refuses an empty job, a link that is not one, and strangers', async () => {
    const { t, raw } = await deployment();
    await expect(t.mutation(api.jobs.add, {})).rejects.toThrow(/Paste/);
    await expect(t.mutation(api.jobs.add, { url: 'javascript:alert(1)' })).rejects.toThrow(/web address/);
    await expect(raw.query(api.jobs.list, {})).rejects.toThrow(/Sign in/);
  });
});
