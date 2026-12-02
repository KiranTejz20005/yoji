// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { defineSchema } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { integrationTables } from './integrationsSchema';
import { USER_SCOPES } from './providers/slack';
import base from './schema';
import { sealedBefore } from './sealed.fixture';

const schema = defineSchema({ ...base.tables, ...integrationTables });
const modules = import.meta.glob('./**/*.ts');

/** A Slack Connect channel shared with another company, and two threads in it that one person answered minutes apart. */
const CHANNEL = 'C0SHARED';
const THREAD_A = '1796133736.473509';
const THREAD_B = '1795799252.630109';
const MENTION_IN_A = '1796171714.634549';

/** What the fake Slack says to chat.postMessage next: Slack's own response body. */
let answer: Record<string, unknown> = {};
let posts: Record<string, unknown>[] = [];

beforeEach(() => {
  posts = [];
  answer = { ok: true, ts: '1796172181.811609', channel: CHANNEL };
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = url.pathname.replace('/api/', '');
    const params = typeof init?.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : Object.fromEntries(url.searchParams);
    if (url.host !== 'slack.com') return new Response('{}', { status: 500 });
    if (method === 'chat.postMessage') {
      posts.push(params);
      return Response.json(answer);
    }
    return Response.json({ ok: false, error: 'unexpected_method' });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const connectionId = await ctx.db.insert('connections', {
      provider: 'slack', accountId: 'T1:U1', label: 'Acme', status: 'active', accessToken: await sealedBefore('xoxp-own'), scope: USER_SCOPES.join(','), createdAt: 1, meta: { userId: 'U1', teamId: 'T1', users: { U1: { name: 'Mara' } } },
    } as never);
    const item = (ts: string, thread: string) => ctx.db.insert('inbox', {
      provider: 'slack', connectionId, externalId: `T1:U1:${CHANNEL}:${ts}`, kind: 'mention', title: 'Regarding Thursday', body: 'Regarding Thursday', author: 'Sam', context: '#studio-shared',
      url: `https://acme.slack.com/archives/${CHANNEL}/p${ts.replace('.', '')}?thread_ts=${thread}&cid=${CHANNEL}`, createdAt: 1, read: false, archived: false,
    } as never);
    return { connectionId, inA: await item(MENTION_IN_A, THREAD_A), inB: await item('1796171441.710249', THREAD_B) };
  });
  await t.mutation(api.data.init, {});
  return { t, ...ids };
}

const sends = (t: ReturnType<typeof convexTest>) => t.run(async (ctx) => (await ctx.db.query('slackSends').collect()).map(({ _id, _creationTime, at, connectionId, ...row }) => row));
const reply = (t: ReturnType<typeof convexTest>, id: Id<'inbox'>, text: string) => t.action(api.inbox.reply, { id, text, quick: true });

describe('an Inbox Slack reply counts as sent only when Slack returns its ts, and every outcome is recorded', () => {
  it('posts into the item’s own thread and records where it went and the ts Slack gave, with no message text', async () => {
    const { t, inA } = await setup();
    const out = await reply(t, inA, 'understandable! Here are the details');
    expect(posts).toEqual([{ channel: CHANNEL, thread_ts: THREAD_A, text: 'understandable! Here are the details' }]);
    expect(out).toMatchObject([{ ts: '1796172181.811609', mine: true, text: 'understandable! Here are the details' }]);
    expect(await sends(t)).toEqual([{ itemId: inA, channel: CHANNEL, threadTs: THREAD_A, ts: '1796172181.811609' }]);
    expect(JSON.stringify(await sends(t))).not.toContain('understandable');
  });

  it('keeps two threads by the same person apart: each item replies into its own thread, never the other', async () => {
    const { t, inA, inB } = await setup();
    await reply(t, inA, 'one');
    await reply(t, inB, 'two');
    expect(posts.map((p) => p.thread_ts)).toEqual([THREAD_A, THREAD_B]);
  });

  it.each([
    ['not_in_channel', /You aren’t in this channel in Slack, so the reply wasn’t posted\. Join it in Slack, then retry \(not_in_channel\)/],
    ['channel_not_found', /Slack can’t find this channel for your account, so the reply wasn’t posted \(channel_not_found\)/],
    ['restricted_action', /Slack doesn’t let you post here \(a workspace or shared channel setting\), so the reply wasn’t posted \(restricted_action\)/],
    ['restricted_action_read_only_channel', /shared channel setting\), so the reply wasn’t posted \(restricted_action_read_only_channel\)/],
    ['team_access_not_granted', /shared channel setting\), so the reply wasn’t posted \(team_access_not_granted\)/],
    ['ekm_access_denied', /key management blocked this reply, so it wasn’t posted \(ekm_access_denied\)/],
    ['is_archived', /archived in Slack, so the reply wasn’t posted \(is_archived\)/],
    ['missing_scope', /Add the chat:write user scope to the Slack app, then reconnect Slack in Settings \(missing_scope\)/],
    ['invalid_auth', /Slack signed yoji out\. Reconnect Slack in Settings, then retry \(invalid_auth\)/],
    ['some_new_error', /Slack didn’t post the reply \(some_new_error\)/],
  ])('Slack refusing with %s fails the reply with a clear reason and records the refusal', async (error, reason) => {
    const { t, inA } = await setup();
    answer = { ok: false, error };
    await expect(reply(t, inA, 'hello')).rejects.toThrow(reason);
    expect(await sends(t)).toEqual([{ itemId: inA, channel: CHANNEL, threadTs: THREAD_A, error: expect.stringMatching(reason) }]);
  });

  it('an ok from Slack without a ts is not a sent reply', async () => {
    const { t, inA } = await setup();
    answer = { ok: true };
    await expect(reply(t, inA, 'hello')).rejects.toThrow(/Slack didn’t post the reply \(no_ts\)/);
    const rows = await sends(t);
    expect(rows).toEqual([{ itemId: inA, channel: CHANNEL, threadTs: THREAD_A, error: expect.stringContaining('no_ts') }]);
  });

  it('disconnecting Slack drops its send records with everything else it synced', async () => {
    const { t, inA, connectionId } = await setup();
    await reply(t, inA, 'hello');
    await t.mutation(api.integrations.disconnect, { id: connectionId });
    expect(await sends(t)).toEqual([]);
  });
});
