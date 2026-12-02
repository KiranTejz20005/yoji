// The reply box names the Slack thread a reply goes to (its first message, when it was posted, and a link to it in
// Slack), so two threads by the same person in one channel can't be mistaken for each other.
import { describe, expect, it, vi } from 'vitest';
import { replyPlaceholder, replyThreadOf, type InboxItem, type ThreadMessage } from './integrations';

vi.mock('convex/react', () => ({ ConvexReactClient: class {} }));

const CHANNEL = 'C0SHARED';
const THREAD_A = '1796133736.473509';
const item = (over: Partial<InboxItem> = {}): Pick<InboxItem, 'provider' | 'kind' | 'externalId' | 'url'> => ({
  provider: 'slack', kind: 'mention', externalId: `T1:U1:${CHANNEL}:1796171714.634549`,
  url: `https://acme.slack.com/archives/${CHANNEL}/p1796171714634549?thread_ts=${THREAD_A}&cid=${CHANNEL}`, ...over,
});
const msg = (ts: string, text: string, over: Partial<ThreadMessage> = {}): ThreadMessage => ({ ts, author: 'Mara', text, files: 0, ...over });
const thread = [
  msg(THREAD_A, '\n  Studio Three plan for the week\nwith things after the holidays'),
  msg('1796171535.888979', 'like this?', { author: 'Sam' }),
  msg('1796171714.634549', 'regarding Thursdays Hero', { author: 'Sam' }),
];

describe('the thread a Slack reply goes to', () => {
  it('is the item’s thread, named by its first message’s first line, with a link that opens that thread in Slack', () => {
    expect(replyThreadOf(item(), thread)).toEqual({
      ts: THREAD_A,
      root: thread[0],
      line: 'Studio Three plan for the week',
      link: `https://acme.slack.com/archives/${CHANNEL}/p1796133736473509?thread_ts=${THREAD_A}&cid=${CHANNEL}`,
    });
    expect(replyPlaceholder(replyThreadOf(item(), thread))).toBe('Reply in thread: Studio Three plan for the week');
  });

  it('is the item’s own message when it isn’t in a thread yet, so the reply starts one there', () => {
    const top = item({ url: `https://acme.slack.com/archives/${CHANNEL}/p1796171714634549` });
    expect(replyThreadOf(top, null)).toEqual({ ts: '1796171714.634549', link: `https://acme.slack.com/archives/${CHANNEL}/p1796171714634549?thread_ts=1796171714.634549&cid=${CHANNEL}` });
  });

  it('never names a different thread’s first message, even when the conversation shown holds other messages', () => {
    const other = [msg('1795799252.630109', 'Sam’s thread from Nov 27'), msg('1796171441.710249', 'you mean like this', { author: 'Sam' })];
    const target = replyThreadOf(item(), other);
    expect(target?.root).toBeUndefined();
    expect(target?.line).toBeUndefined();
    expect(replyPlaceholder(target)).toBe('Reply in thread…');
  });

  it('clips a long first line and names a first message that is only a file', () => {
    const long = replyThreadOf(item(), [msg(THREAD_A, 'x'.repeat(200))]);
    expect(long?.line).toHaveLength(90);
    expect(replyPlaceholder(long)).toBe(`Reply in thread: ${'x'.repeat(39)}…`);
    expect(replyThreadOf(item(), [msg(THREAD_A, '', { files: 1 })])?.line).toBe('Shared a file');
  });

  it('falls back to the first message’s own link for Slack’s address when the item has none', () => {
    const bare = item({ url: '' });
    const ts = '1796171714.634549';
    expect(replyThreadOf(bare, [msg(ts, 'hi', { url: `https://acme.slack.com/archives/${CHANNEL}/p1796171714634549` })])?.link).toBe(`https://acme.slack.com/archives/${CHANNEL}/p1796171714634549?thread_ts=${ts}&cid=${CHANNEL}`);
    expect(replyThreadOf(bare, null)).toEqual({ ts });
  });

  it('is not shown for DMs or for other providers', () => {
    expect(replyThreadOf(item({ kind: 'dm', externalId: `T1:U1:D1:dm` }), null)).toBeNull();
    expect(replyThreadOf(item({ provider: 'asana' }), null)).toBeNull();
  });
});
