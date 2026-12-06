// A button anywhere in the app hands the agent panel a question about what you're looking at: a document, a file, a
// note or an Inbox item. The panel opens on a new chat and sends it as soon as it can (AgentPanel's effect takes it).
import { useSyncExternalStore } from 'react';
import { clipContext, type AgentContext } from '../../shared/agent';
import { setAgentChat } from '../../shared/agentClient';
import { t } from '../../shared/i18n';
import { setUI, toast } from './store';

export interface AgentAsk { context: AgentContext; text: string }

let pending: AgentAsk | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Opens the agent panel on a new chat and queues `text` with `context` to send there. */
export function askAgent(context: AgentContext, text: string): void {
  pending = { context, text };
  setAgentChat(null);
  setUI({ agent: true, agentMin: false });
  emit();
}

export const useAgentAsk = (): AgentAsk | null => useSyncExternalStore((cb) => (listeners.add(cb), () => void listeners.delete(cb)), () => pending);

/** Takes the queued question: the panel calls this once it can send it. */
export function takeAgentAsk(): AgentAsk | null {
  const p = pending;
  pending = null;
  if (p) emit();
  return p;
}

export type AskIntent = 'summarize' | 'tasks' | 'draft';
const SENDS = { summarize: 'content.ask.sendSummarize', tasks: 'content.ask.sendTasks', draft: 'content.ask.sendDraft' } as const;

/** Asks about a document, file or note's words. Says so, and asks nothing, when there are none to read. */
export function askAboutText(kind: 'document' | 'file' | 'note', label: string, words: string, intent: AskIntent, id?: string): void {
  const body = words.replace(/\u0000/g, '').trim();
  if (!body) return void toast(t('content.ask.empty'), false, 'info');
  const { text, truncated } = clipContext(body);
  askAgent({ kind, label, text, intent, ...(truncated ? { truncated } : {}), ...(id ? { ids: [id] } : {}) }, t(SENDS[intent]));
}
