// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from './_generated/api';
import { localPrompt, PROMPT_MAX } from './localAgent';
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

describe('localPrompt', () => {
  it('puts the system prompt, the turns and the task in one text, and forbids tools', () => {
    const text = localPrompt([
      { role: 'system', content: 'Reply with JSON only.' },
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
      { role: 'user', content: 'Plan my day' },
    ]);
    expect(text).toMatch(/Do not use any tools/);
    expect(text).toContain('## System\nReply with JSON only.');
    expect(text).toContain('User: Hi\n\nAssistant: Hello\n\nUser: Plan my day');
    expect(text.endsWith('Now write the Assistant’s next reply.')).toBe(true);
  });
  it('names attachments it can’t pass on, and copes with no messages', () => {
    const text = localPrompt([{ role: 'user', content: 'Look', files: [{ type: 'image/png', name: 'a.png', data: 'AAAA' }] }]);
    expect(text).toContain('a.png');
    expect(text).not.toContain('AAAA');
    expect(localPrompt([])).toContain('User: (no message)');
  });
  it('keeps a huge conversation under the limit, its start and its end', () => {
    const text = localPrompt([{ role: 'user', content: `START ${'x'.repeat(PROMPT_MAX * 2)} END` }]);
    expect(text.length).toBeLessThanOrEqual(PROMPT_MAX + 100);
    expect(text).toContain('earlier text left out');
    expect(text).toContain('END');
  });
});

describe('the relay to the desktop app', () => {
  it('offers a queued run once, takes its answer back, and ignores a second taker', async () => {
    const { t } = await deployment();
    const id = await t.mutation(internal.localAgent.enqueue, { agent: 'claude', model: 'sonnet', prompt: 'hello' });
    expect(await t.query(api.localAgent.pending, {})).toEqual([{ _id: id, agent: 'claude', model: 'sonnet', prompt: 'hello' }]);
    expect(await t.mutation(api.localAgent.claim, { id })).toBe(true);
    expect(await t.mutation(api.localAgent.claim, { id })).toBe(false);
    expect(await t.query(api.localAgent.pending, {})).toEqual([]);
    expect((await t.query(internal.localAgent.read, { id }))?.status).toBe('running');
    await t.mutation(api.localAgent.finish, { id, text: 'the answer' });
    expect(await t.query(internal.localAgent.read, { id })).toEqual({ status: 'done', text: 'the answer', error: undefined });
    await t.mutation(internal.localAgent.drop, { id });
    expect(await t.query(internal.localAgent.read, { id })).toBeNull();
  });

  it('records a failure and does not let a finished run be changed', async () => {
    const { t } = await deployment();
    const id = await t.mutation(internal.localAgent.enqueue, { agent: 'opencode', model: 'default', prompt: 'p' });
    await t.mutation(api.localAgent.claim, { id });
    await t.mutation(api.localAgent.fail, { id, error: 'opencode isn’t installed' });
    expect(await t.query(internal.localAgent.read, { id })).toMatchObject({ status: 'error', error: 'opencode isn’t installed' });
    await t.mutation(api.localAgent.finish, { id, text: 'late' });
    expect((await t.query(internal.localAgent.read, { id }))?.status).toBe('error');
  });

  it('never offers a run that went stale', async () => {
    const { t, raw } = await deployment();
    await raw.run((ctx) => ctx.db.insert('localRuns', { agent: 'claude', model: 'default', prompt: 'old', status: 'queued', createdAt: Date.now() - 16 * 60_000 }));
    expect(await t.query(api.localAgent.pending, {})).toEqual([]);
  });

  it('answers only the owner', async () => {
    const { raw } = await deployment();
    await expect(raw.query(api.localAgent.pending, {})).rejects.toThrow();
    await expect(raw.mutation(api.localAgent.claim, { id: 'x' as never })).rejects.toThrow();
  });
});

describe('connecting a local agent', () => {
  it('adds it as the active provider with its own name, and reuses the row on a second connect', async () => {
    const { t } = await deployment();
    const id = await t.mutation(api.models.connectLocal, { agent: 'claude', model: 'sonnet' });
    let status = await t.query(api.models.status, {});
    expect(status.active).toMatchObject({ kind: 'local', name: 'Claude Code', model: 'sonnet' });
    expect(status.providers).toEqual([expect.objectContaining({ _id: id, kind: 'local', name: 'Claude Code', agent: 'claude', hasKey: false })]);
    expect(await t.mutation(api.models.connectLocal, { agent: 'claude' })).toBe(id);
    status = await t.query(api.models.status, {});
    expect(status.providers).toHaveLength(1);
    expect(status.active?.model).toBe('default');
  });

  it('keeps one active provider among several', async () => {
    const { t } = await deployment();
    await t.mutation(api.models.connectLocal, { agent: 'claude' });
    await t.mutation(api.models.connectLocal, { agent: 'opencode', model: 'anthropic/claude-sonnet-4' });
    const status = await t.query(api.models.status, {});
    expect(status.providers).toHaveLength(2);
    expect(status.providers.filter((p) => p.active)).toHaveLength(1);
    expect(status.active).toMatchObject({ name: 'OpenCode', model: 'anthropic/claude-sonnet-4' });
  });

  it('refuses a model name that is not one, so nothing odd reaches a command line', async () => {
    const { t } = await deployment();
    for (const bad of ['--help', 'a b', 'x;rm -rf', '$(whoami)', '']) {
      if (!bad) continue;
      await expect(t.mutation(api.models.connectLocal, { agent: 'claude', model: bad })).rejects.toThrow();
    }
  });

  it('removes like any provider', async () => {
    const { t } = await deployment();
    const id = await t.mutation(api.models.connectLocal, { agent: 'claude' });
    await t.mutation(api.models.remove, { id });
    expect((await t.query(api.models.status, {})).providers).toEqual([]);
  });
});
