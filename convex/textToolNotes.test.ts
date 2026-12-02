import { describe, expect, it } from 'vitest';
import { textTools, type ChatTurn } from './providers/models';
import { WEB_TOOLS } from '../src/shared/webSearch';

// The text tool protocol's own notes (a call in a form that can't run, the round that must answer) go in the system
// prompt for that one call. In a user turn the model takes them for the person's words and answers them.

async function run(replies: string[], rounds = 3) {
  const sent: ChatTurn[][] = [];
  const result = await textTools(async (m) => (sent.push(m), { text: replies.shift() ?? 'Done.', claude: true, finish: 'stop', cost: null }), [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'what does a rogue pay for honor gear?' }], { specs: WEB_TOOLS, rounds, run: async () => 'Some results.' });
  return { sent, result };
}

const said = (turns: ChatTurn[]) => turns.filter((m) => m.role !== 'system').map((m) => m.content).join('\n');

describe('text tools: notes from yoji', () => {
  it('asks for the call form again in the system prompt, never as the person, and drops the call that couldn’t run', async () => {
    const { sent, result } = await run(['<invoke name="web_search">undefined</invoke>', 'About 3,000 honor.']);
    expect(result?.text).toBe('About 3,000 honor.');
    expect(sent[1]![0]).toMatchObject({ role: 'system', content: expect.stringContaining('wasn’t in the form asked for') });
    expect(sent[1]![0]!.content).toContain('<web_search>query</web_search>');
    expect(sent[1]!.slice(1)).toEqual(sent[0]!.slice(1));
    expect(said(sent[1]!)).not.toMatch(/form asked for|invoke|Note from yoji/);
  });

  it('tells the last round to answer in the system prompt, and leaves the tool results turn as it was', async () => {
    const { sent } = await run(['<web_search>rogue honor gear</web_search>', 'About 3,000 honor.'], 1);
    const last = sent[1]!;
    expect(last[0]!.content).toContain('answer now from what you have');
    expect(last.at(-1)).toEqual({ role: 'user', content: 'Tool results:\n\nweb_search("rogue honor gear"):\nSome results.' });
    expect(said(last)).not.toMatch(/Answer now|Note from yoji/i);
  });
});
