// Local coding agents (Claude Code, OpenCode) as a model provider. Convex can't reach a program on the user's computer, so a
// reply is relayed: the turn writes a `localRuns` row and waits, the desktop app (src/renderer/src/localAgentRunner.ts) sees
// the row, claims it, runs the agent's own command on the user's machine under their own sign-in, and writes the answer back.
// Nothing here holds a key. With no desktop app open, the turn says so after CLAIM_WAIT instead of hanging.
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalMutation, internalQuery, type ActionCtx } from './_generated/server';
import { userMutation, userQuery } from './lib';
import { localAgent } from './localAgentTypes';
import { LOCAL_NAMES, textOnly, type ChatTurn, type Generated, type LocalAgent } from './providers/models';
import { ProviderError } from './providers/shared';

export const localRunFields = {
  agent: localAgent,
  model: v.string(),
  prompt: v.string(),
  status: v.union(v.literal('queued'), v.literal('running'), v.literal('done'), v.literal('error')),
  text: v.optional(v.string()),
  error: v.optional(v.string()),
  createdAt: v.number(),
  claimedAt: v.optional(v.number()),
};

/** How long a turn waits for the desktop app to pick its run up before saying nobody is there. */
export const CLAIM_WAIT = 45_000;
/** How long a turn waits in all, inside Convex's ten-minute action limit. */
export const RUN_WAIT = 8 * 60_000;
const POLL = 1500;
/** A queued run older than this is never offered, and is swept the next time one is queued. */
const STALE = 15 * 60_000;
/** The most text a turn sends to an agent, and takes back from it. */
export const PROMPT_MAX = 400_000;
export const REPLY_MAX = 200_000;

const INSTRUCTIONS = [
  'You are answering a message inside the yoji app, as a plain language model.',
  'Do not use any tools: do not read or change files, run commands, browse, or ask permission. Just write the reply.',
  'Follow the instructions in the System section exactly, including any required output format. Reply with the answer only.',
].join(' ');

/** The one text a coding agent is given for a conversation: the system prompt, then each turn, then what to do. */
export function localPrompt(messages: readonly ChatTurn[]): string {
  const plain = textOnly([...messages]);
  const system = plain.filter((m) => m.role === 'system').map((m) => m.content.trim()).filter(Boolean).join('\n\n');
  const turns = plain.filter((m) => m.role !== 'system').map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.trim()}`).join('\n\n');
  const text = [INSTRUCTIONS, system ? `## System\n${system}` : '', `## Conversation\n${turns || 'User: (no message)'}`, 'Now write the Assistant’s next reply.'].filter(Boolean).join('\n\n');
  return text.length <= PROMPT_MAX ? text : `${text.slice(0, 20_000)}\n\n[…earlier text left out…]\n\n${text.slice(-(PROMPT_MAX - 20_100))}`;
}

/** Runs the owner's desktop app should do now: queued, and recent enough to still matter. */
export const pending = userQuery({
  args: {},
  handler: async (ctx) => {
    const fresh = Date.now() - STALE;
    const rows = await ctx.db.query('localRuns').withIndex('by_status', (q) => q.eq('status', 'queued')).collect();
    return rows.filter((r) => r.createdAt > fresh).map((r) => ({ _id: r._id, agent: r.agent, model: r.model, prompt: r.prompt }));
  },
});

/** Takes a queued run for this app. Only one app can: the others hear false and leave it. */
export const claim = userMutation({
  args: { id: v.id('localRuns') },
  handler: async (ctx, { id }): Promise<boolean> => {
    const r = await ctx.db.get(id);
    if (!r || r.status !== 'queued') return false;
    await ctx.db.patch(id, { status: 'running', claimedAt: Date.now() });
    return true;
  },
});

export const finish = userMutation({
  args: { id: v.id('localRuns'), text: v.string() },
  handler: async (ctx, { id, text }): Promise<void> => {
    const r = await ctx.db.get(id);
    if (r?.status === 'running') await ctx.db.patch(id, { status: 'done', text: text.slice(0, REPLY_MAX) });
  },
});

export const fail = userMutation({
  args: { id: v.id('localRuns'), error: v.string() },
  handler: async (ctx, { id, error }): Promise<void> => {
    const r = await ctx.db.get(id);
    if (r && (r.status === 'running' || r.status === 'queued')) await ctx.db.patch(id, { status: 'error', error: error.slice(0, 600) });
  },
});

export const enqueue = internalMutation({
  args: { agent: localAgent, model: v.string(), prompt: v.string() },
  handler: async (ctx, row): Promise<Id<'localRuns'>> => {
    const old = Date.now() - 2 * STALE;
    for (const r of await ctx.db.query('localRuns').collect()) if (r.createdAt < old) await ctx.db.delete(r._id);
    return ctx.db.insert('localRuns', { ...row, status: 'queued', createdAt: Date.now() });
  },
});

export const read = internalQuery({
  args: { id: v.id('localRuns') },
  handler: async (ctx, { id }) => {
    const r = await ctx.db.get(id);
    return r && { status: r.status, text: r.text, error: r.error };
  },
});

export const drop = internalMutation({
  args: { id: v.id('localRuns') },
  handler: async (ctx, { id }): Promise<void> => {
    if (await ctx.db.get(id)) await ctx.db.delete(id);
  },
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** One reply from a local agent: relays the conversation to the desktop app and waits for the answer. */
export async function generateLocal(ctx: ActionCtx, agent: LocalAgent, model: string, messages: ChatTurn[], wait = { claim: CLAIM_WAIT, run: RUN_WAIT, poll: POLL }): Promise<Generated> {
  const name = LOCAL_NAMES[agent];
  const id = await ctx.runMutation(internal.localAgent.enqueue, { agent, model, prompt: localPrompt(messages) });
  const started = Date.now();
  try {
    for (;;) {
      const r = await ctx.runQuery(internal.localAgent.read, { id });
      if (!r) throw new ProviderError(`${name}’s run was lost. Try again.`, 502);
      if (r.status === 'done') {
        const text = (r.text ?? '').trim();
        if (!text) throw new ProviderError(`${name} sent back an empty answer.`, 502);
        return { text, claude: agent === 'claude', finish: 'stop', cost: null };
      }
      if (r.status === 'error') throw new ProviderError(r.error || `${name} couldn’t answer.`, 502);
      const waited = Date.now() - started;
      if (r.status === 'queued' && waited > wait.claim) throw new ProviderError(`${name} runs on your computer, through the yoji desktop app. Open yoji there, make sure ${name} is installed and signed in, then try again.`, 503);
      if (waited > wait.run) throw new ProviderError(`${name} took too long to answer.`, 504);
      await sleep(wait.poll);
    }
  } finally {
    await ctx.runMutation(internal.localAgent.drop, { id }).catch(() => undefined);
  }
}

