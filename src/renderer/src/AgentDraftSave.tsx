// "Save to Content" under a draft the agent wrote after Draft content: the first line becomes the piece's title and the
// rest its notes, on the Content board's Idea stage.
import { useState, type ReactElement } from 'react';
import { contentCreate, contentUpdate, type AgentConn } from '../../shared/agentClient';
import { draftFromReply } from '../../shared/contentPlan';
import { t } from '../../shared/i18n';
import { toast } from './store';
import { openTab } from './Tabs';

export function AgentDraftSave({ conn, text }: { conn: AgentConn; text: string }): ReactElement | null {
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const draft = draftFromReply(text);
  if (!draft) return null;
  const save = async () => {
    setState('saving');
    try {
      const id = await contentCreate(conn, draft.title, 'idea');
      if (draft.notes) await contentUpdate(conn, id as string, { notes: draft.notes });
      setState('saved');
      toast(t('content.draft.saved'), false, 'success', { label: t('content.reminder.open'), run: () => openTab({ kind: 'content' }) });
    } catch {
      setState('idle');
      toast(t('content.draft.failed'), false, 'error');
    }
  };
  return <button type="button" className="btn ghost ya-savedraft" disabled={state !== 'idle'} onClick={() => void save()}>{state === 'saved' ? t('content.draft.savedLabel') : t('content.draft.save')}</button>;
}
