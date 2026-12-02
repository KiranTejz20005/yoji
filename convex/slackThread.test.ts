import { describe, expect, it } from 'vitest';
import { thread, THREAD_KEEP, type SlackApi } from './providers/slack';

// A long Slack thread (a status thread with hundreds of replies): conversations.replies lists it oldest first, a page at
// a time, and repeats the thread's first message at the top of every page. A read that stops at the first page never
// sees the newest replies, so the Inbox, sync and yoji Agent all missed a reply the person could see in Slack.

const ts = (i: number) => `1796143224.${String(i).padStart(6, '0')}`;
const known = { U1: { name: 'Mara' }, U2: { name: 'Theo Park' } };

function longThread(replies: number) {
  const all = Array.from({ length: replies + 1 }, (_, i) => ({ ts: ts(i), user: i % 2 || i === replies ? 'U2' : 'U1', text: i === replies ? 'On timing, could we start later?' : `update ${i}`, thread_ts: ts(0) }));
  const calls: Record<string, unknown>[] = [];
  const s: SlackApi = {
    web: async (method, params) => {
      calls.push({ method, ...params });
      if (method !== 'conversations.replies') return { ok: false, error: 'unexpected' };
      const from = params.cursor ? Number(params.cursor) : 1, page = all.slice(from, from + 199);
      const next = from + 199 < all.length ? String(from + 199) : '';
      return { ok: true, messages: [all[0], ...page], has_more: !!next, response_metadata: { next_cursor: next } };
    },
  };
  return { s, calls };
}

describe('reading a Slack thread', () => {
  it('reads a thread longer than one page to its end, and keeps its first message and the newest replies', async () => {
    const { s, calls } = longThread(450);
    const { messages } = await thread(s, { channel: 'C9', threadTs: ts(0) }, known, 'U1');
    expect(calls.map((c) => c.cursor)).toEqual([undefined, '200', '399']);
    expect(messages).toHaveLength(THREAD_KEEP);
    expect(messages[0]).toMatchObject({ ts: ts(0), text: 'update 0' });
    expect(messages.at(-1)).toMatchObject({ ts: ts(450), author: 'Theo Park', text: 'On timing, could we start later?' });
    expect(new Set(messages.map((m) => m.ts)).size).toBe(THREAD_KEEP);
    expect(messages.map((m) => Number(m.ts))).toEqual([...messages.map((m) => Number(m.ts))].sort((a, b) => a - b));
  });

  it('reads a short thread in one call, all of it', async () => {
    const { s, calls } = longThread(12);
    const { messages } = await thread(s, { channel: 'C9', threadTs: ts(0) }, known, 'U1');
    expect(calls).toHaveLength(1);
    expect(messages.map((m) => m.ts)).toEqual(Array.from({ length: 13 }, (_, i) => ts(i)));
  });
});
