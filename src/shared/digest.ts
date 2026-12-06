// The daily digest: one notification each morning with what the day holds. Pure, so the main process sends it and the
// tests read it the same way. Counts only: the words come from the language files.
import { dueState, type ContentCard } from './contentPlan';
import type { Model } from './model';

export const DIGEST_DEFAULT_TIME = '08:30';
export const validDigestTime = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

export interface DigestCounts { sessions: number; overdue: number; content: number; contentOverdue: number }

const dayKey = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };

/** What today holds: sessions, overdue tasks, and Content pieces due today or overdue. */
export function digestCounts(m: Model | null, content: readonly ContentCard[], now: number): DigestCounts {
  let today = 0, late = 0;
  for (const c of content) {
    const state = dueState(c, now);
    if (state === 'overdue') late++;
    else if (c.dueAt !== null && state !== 'posted' && dayKey(c.dueAt) === dayKey(now)) today++;
  }
  return { sessions: m ? m.curNext().today.length : 0, overdue: m ? m.overCount() : 0, content: today, contentOverdue: late };
}

export const digestEmpty = (c: DigestCounts): boolean => c.sessions + c.overdue + c.content + c.contentOverdue === 0;

/** Whether today's digest should go out: its time has come and one hasn't been sent today. */
export function digestDue(time: string, now: number, sentDay: string | undefined): boolean {
  const [h, m] = time.split(':').map(Number) as [number, number], d = new Date(now);
  return sentDay !== dayKey(now) && d.getHours() * 60 + d.getMinutes() >= h * 60 + m;
}
export const digestDayKey = dayKey;
