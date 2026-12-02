// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './_generated/api';
import schema from './schema';
import { UNFINISHED } from './turns';
import { sealedBefore } from './sealed.fixture';

// yoji Agent on a Slack Inbox item, the way the user hit it: they pasted a newer message from the same person and asked
// "dont u see his latest message", and the agent apologised for "that last answer wasn't a single JSON object" (a
// note yoji sent as their turn), said the message wasn't in the thread so it couldn't act on it, and offered buttons for
// that answer. Every name and message here is made up.

const replies: string[] = [];
vi.mock('./ai', async (orig) => ({
  ...(await orig<typeof import('./ai')>()),
  generate: vi.fn(async () => ({ text: replies.shift() ?? '{"reply": "Done."}', claude: true, finish: 'stop', cost: 0 })),
}));

const ROOT = { ts: '100.0', author: 'Capy', text: 'Shipped the launch visual to the review board.', files: 0, mine: false };
const COPY = { ts: '200.0', author: 'Theo Park', text: 'Copy for Friday is final. We narrowed the angle to the top-ranked email finder.', files: 0, mine: false };
const thread = vi.hoisted(() => ({ messages: [] as { ts: string; author: string; text: string; files: number; mine: boolean }[], fail: false }));
vi.mock('./providers/slack', async (orig) => ({
  ...(await orig<typeof import('./providers/slack')>()),
  thread: vi.fn(async () => {
    if (thread.fail) throw new Error('ratelimited');
    return { messages: thread.messages, users: {} };
  }),
}));

const modules = import.meta.glob('./**/*.ts');
const PASTED = 'On timing, a couple of our existing projects have been extended since we last spoke, so I need to come back to you on a firm start date. In the meantime, would a later start work on your side too?';
const ASK = `no no dont u see his latest message:\n\n${PASTED}`;

afterEach(() => {
  replies.length = 0;
  thread.messages = [ROOT, COPY];
  thread.fail = false;
  vi.useRealTimers();
});

async function setup() {
  thread.messages = [ROOT, COPY];
  const t = convexTest(schema, modules);
  await t.mutation(api.data.init, {});
  await t.mutation(api.prefs.set, { name: 'profileName', value: 'Mara' });
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const slackConn = await ctx.db.insert('connections', { provider: 'slack', accountId: 'T1:U1', label: 'Slack', status: 'active', accessToken: await sealedBefore('s'), createdAt: now, meta: { userId: 'U1', users: {} } });
    const item = await ctx.db.insert('inbox', { provider: 'slack', connectionId: slackConn, externalId: 'T1:U1:C9:200.0', kind: 'mention', title: COPY.text, body: COPY.text, author: 'Theo Park', context: '#team-launch', url: 'https://example.slack.com/archives/C9/p2000?thread_ts=100.0', createdAt: now, read: false, archived: false });
    return { slackConn, item };
  });
  return { t, ...ids };
}

async function ask(t: ReturnType<typeof convexTest>, item: string, text = ASK) {
  vi.useFakeTimers();
  const sent = await t.mutation(api.agent.send, { text, today: '2026-12-01', timezone: 'America/New_York', context: { kind: 'item', label: 'Theo Park: Copy for Friday is final.', ids: [item] } });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();
  const reply = (await t.query(api.agent.messages, { chatId: sent.chatId })).find((m) => m._id === sent.messageId)!;
  const { generate } = await import('./ai');
  return { reply, calls: vi.mocked(generate).mock.calls.map((c) => c[1]) };
}

describe('yoji Agent on a Slack Inbox item', () => {
  it('reads the item’s Slack thread at turn time, and says a pasted message isn’t anywhere yoji reads', async () => {
    const { t, item } = await setup();
    replies.push('{"reply": "Drafted a reply to Theo about a later start.", "choices": ["Draft a reply to Theo"]}');
    const { reply, calls } = await ask(t, item);
    const turn = calls.at(-1)!.at(-1)!;
    expect(turn.role).toBe('user');
    expect(turn.content).toContain('[Its Slack conversation, read from Slack just now, oldest first:\nCapy: Shipped the launch visual');
    expect(turn.content).toContain('Theo Park: Copy for Friday is final.');
    expect(turn.content).toContain('[The text Mara pasted isn’t in this item, its conversation or anywhere in yoji’s Inbox: it comes from somewhere yoji doesn’t read. Take it as Mara gives it.]');
    expect(turn.content.endsWith(ASK)).toBe(true);
    expect(calls.at(-1)![0]!.content).toContain('When Mara pastes or quotes a message, take it as they give it');
    expect(reply).toMatchObject({ status: 'done', choices: ['Draft a reply to Theo'] });
  });

  it('finds a newer reply in the thread itself, so the pasted text isn’t called missing', async () => {
    const { t, item } = await setup();
    thread.messages = [ROOT, COPY, { ts: '300.0', author: 'Theo Park', text: PASTED, files: 0, mine: false }];
    const { calls } = await ask(t, item);
    const turn = calls.at(-1)!.at(-1)!.content;
    expect(turn).toContain(`Theo Park: ${PASTED}`);
    expect(turn).not.toContain('The text Mara pasted');
  });

  it('names the other Inbox item the pasted text came from', async () => {
    const { t, item, slackConn } = await setup();
    await t.run((ctx) => ctx.db.insert('inbox', { provider: 'slack', connectionId: slackConn, externalId: 'T1:U1:D4:dm', kind: 'dm', title: 'On timing', body: PASTED, author: 'Theo Park', context: 'Direct message', url: 'https://example.slack.com/archives/D4/p3000', createdAt: Date.now(), read: false, archived: false }));
    const { calls } = await ask(t, item);
    expect(calls.at(-1)!.at(-1)!.content).toMatch(/\[The text Mara pasted is from another Inbox item, i:\S+ \(Slack, Theo Park in Direct message\), not this one\.\]/);
  });

  it('says when Slack didn’t answer instead of passing the item off as the whole conversation', async () => {
    const { t, item } = await setup();
    thread.fail = true;
    const { calls } = await ask(t, item);
    expect(calls.at(-1)!.at(-1)!.content).toContain('[yoji couldn’t read its Slack conversation just now. Only the item above is known.]');
  });

  it('asks again in the system prompt, never as Mara, and drops a reply’s apology for the format', async () => {
    const { t, item } = await setup();
    replies.push(
      'Theo is asking whether a later start works for you.',
      '{"reply": "Mara, you’re right, that last answer wasn’t a single JSON object. The content stands: Theo is asking whether a later start works for you.", "choices": ["Draft a reply to Theo"]}',
    );
    const { reply, calls } = await ask(t, item);
    expect(calls).toHaveLength(2);
    const retry = calls[1]!;
    expect(retry[0]).toMatchObject({ role: 'system', content: expect.stringContaining('Note from yoji, not from Mara: your last try at this step wasn’t one JSON object') });
    expect(retry.slice(1)).toEqual(calls[0]!.slice(1));
    expect(retry.some((m) => m.role !== 'system' && /JSON object|Note from yoji/.test(m.content))).toBe(false);
    expect(reply).toMatchObject({ status: 'done', text: 'Theo is asking whether a later start works for you.', choices: ['Draft a reply to Theo'] });
  });

  it('drops the apology from prose saved after a second miss, and from a reply saved before this fix in the next turn’s history', async () => {
    const { t, item } = await setup();
    replies.push('plain words', 'Mara, you’re right, that last answer wasn’t a single JSON object. Theo wants a later start.');
    const first = await ask(t, item);
    expect(first.reply).toMatchObject({ status: 'done', text: 'Theo wants a later start.' });
    replies.push('you’re right, my previous reply wasn’t valid JSON.', 'you’re right, my previous reply wasn’t valid JSON.');
    const lost = await ask(t, item, 'and now?');
    expect(lost.reply).toMatchObject({ status: 'error', text: UNFINISHED.agent });
    await t.run((ctx) => ctx.db.patch(first.reply._id as never, { text: 'Mara, you’re right, that last answer wasn’t a single JSON object. The content stands: the timing message isn’t in this Slack thread.' }));
    vi.useFakeTimers();
    await t.mutation(api.agent.send, { chatId: first.reply.chatId, text: 'what does he want', today: '2026-12-01', timezone: 'America/New_York' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.useRealTimers();
    const { generate } = await import('./ai');
    const history = vi.mocked(generate).mock.calls.at(-1)![1];
    expect(history.find((m) => m.role === 'assistant')!.content).toBe('The timing message isn’t in this Slack thread.');
    expect(history.some((m) => m.role !== 'system' && m.content.includes('JSON'))).toBe(false);
  });

  it('tells the model its tool calls ran out in the system prompt, not in the results turn', async () => {
    const { t, item } = await setup();
    replies.push(`{"calls": [${Array.from({ length: 30 }, () => '{"tool": "listLabels", "args": {}}').join(', ')}]}`, '{"reply": "No labels yet."}');
    const { reply, calls } = await ask(t, item);
    const next = calls.at(-1)!;
    expect(next[0]!.content).toContain('Note from yoji, not from Mara: that was the last tool call for this turn.');
    expect(next.at(-1)).toMatchObject({ role: 'user', content: expect.stringMatching(/^Results:/) });
    expect(next.some((m) => m.role === 'user' && /last tool call|reply now/.test(m.content))).toBe(false);
    expect(reply.text).toBe('No labels yet.');
  });

  it('tells the model it is out of steps in the system prompt, not as Mara', async () => {
    const { t, item } = await setup();
    for (let i = 0; i < 8; i++) replies.push('{"calls": [{"tool": "listLabels", "args": {}}]}');
    replies.push('{"reply": "Here is where things stand."}');
    const { reply, calls } = await ask(t, item);
    const last = calls.at(-1)!;
    expect(last[0]!.content).toContain('Note from yoji, not from Mara: this turn is out of tool steps.');
    expect(last.at(-1)).toMatchObject({ role: 'user', content: expect.stringMatching(/^Results:/) });
    expect(last.some((m) => m.role === 'user' && m.content.includes('Stop using tools'))).toBe(false);
    expect(reply.text).toBe('Here is where things stand.');
  });
});
