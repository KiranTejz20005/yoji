// Content reminders and the daily digest, from the main process so they come with no window open (the main window is
// released after a while hidden, windows.ts). The board arrives from data.ts; every few seconds this checks which
// reminders have come due, so one missed while the Mac slept fires on waking. Firing records the due time on the piece
// (content.markReminded), so it fires once on any device; Snooze moves it (content.snooze).
import { Notification } from 'electron';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { dueReminders, fireAt, type ContentCard } from '../shared/contentPlan';
import { whenText } from '../shared/contentWhen';
import { digestCounts, digestDayKey, digestDue, digestEmpty } from '../shared/digest';
import { t } from '../shared/i18n';
import { digestSentDay, markDigestSent, settings } from './config';
import { currentModel, dataClient } from './data';

const CHECK_MS = 15e3;
export const SNOOZE_MS = 3600e3;

let rows: ContentCard[] = [];
let known = false;
let open: () => void = () => undefined;
let timer: NodeJS.Timeout | undefined;
const firing = new Set<string>();
const live = new Set<Notification>();

const paused = () => settings().pausedUntil > Date.now();
const on = () => (settings().notifications || settings().inboxNotifications) && Notification.isSupported();

/** The Content board as data.ts last read it; null when there is none to read (no connection, or an older backend). */
export function setContent(next: ContentCard[] | null): void {
  known = next !== null;
  rows = next ?? [];
  check();
}

/** Starts the checks. `show` opens the Content page. */
export function startContentNotify(show: () => void): void {
  open = show;
  clearInterval(timer);
  timer = setInterval(check, CHECK_MS);
  timer.unref?.();
}

function announce(card: ContentCard, due: number): void {
  const n = new Notification({
    title: t('content.reminder.title'),
    body: t(due < Date.now() ? 'content.reminder.late' : 'content.reminder.body', { title: card.title, when: whenText(due) }),
    timeoutType: 'never',
    actions: [
      { type: 'button', text: t('content.reminder.open') },
      { type: 'button', text: t('content.reminder.snooze') },
    ],
  });
  live.add(n);
  const done = () => live.delete(n);
  n.on('click', () => { done(); open(); });
  n.on('action', (_e, index) => {
    done();
    if (index === 0) return open();
    void dataClient()?.mutation(api.content.snooze, { id: card._id as Id<'contentItems'>, until: Date.now() + SNOOZE_MS }).catch(() => undefined);
  });
  n.on('close', done);
  n.show();
}

function check(): void {
  const client = dataClient();
  if (!client || !known) return;
  if (on() && !paused()) {
    for (const card of dueReminders(rows, Date.now())) {
      const key = `${card._id}:${card.dueAt}:${fireAt(card)}`;
      if (card.dueAt === null || firing.has(key)) continue;
      firing.add(key);
      announce(card, card.dueAt);
      void client.mutation(api.content.markReminded, { id: card._id as Id<'contentItems'>, dueAt: card.dueAt }).catch(() => firing.delete(key));
    }
  }
  digest();
}

/** The morning digest, once a day, a little after its time if the Mac was asleep at it. Nothing is sent on an empty day. */
function digest(): void {
  const { digest: wanted, digestTime } = settings();
  const now = Date.now();
  if (!wanted || !on() || paused() || !digestDue(digestTime, now, digestSentDay())) return;
  const m = currentModel();
  // Wait for the data to load rather than send an empty day.
  if (!m) return;
  markDigestSent(digestDayKey(now));
  const c = digestCounts(m, rows, now);
  if (digestEmpty(c)) return;
  const parts = [
    c.sessions ? t('content.digest.sessions', { n: String(c.sessions) }) : '',
    c.overdue ? t('content.digest.overdue', { n: String(c.overdue) }) : '',
    c.content ? t('content.digest.content', { n: String(c.content) }) : '',
    c.contentOverdue ? t('content.digest.contentLate', { n: String(c.contentOverdue) }) : '',
  ].filter(Boolean);
  const n = new Notification({ title: t('content.digest.title'), body: parts.join(' · ') });
  live.add(n);
  n.on('click', () => { live.delete(n); open(); });
  n.on('close', () => live.delete(n));
  n.show();
}
