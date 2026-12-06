// The Content page's rules: the pipeline a piece moves through, which platforms it is for, and when to remind you.
// Pure, so the page, the reminder timers and Convex (convex/content.ts) all agree.

export const STAGES = ['idea', 'planning', 'scripting', 'editing', 'toPost', 'posted'] as const;
export type Stage = (typeof STAGES)[number];

export const PLATFORMS = ['x', 'youtube', 'instagram', 'linkedin', 'tiktok', 'facebook', 'threads', 'reddit', 'pinterest'] as const;
export type Platform = (typeof PLATFORMS)[number];

/** Minutes before the due time a reminder fires: at the time itself, 15 minutes, an hour, a day or two days. */
export const REMIND_OPTIONS = [0, 15, 60, 1440, 2880] as const;
export const DEFAULT_REMIND = 60;
export const TITLE_MAX = 200;
export const NOTES_MAX = 5000;
/** A piece due within this long is "soon". */
export const SOON_MS = 24 * 3600e3;

export interface ContentCard {
  _id: string;
  title: string;
  notes: string;
  stage: Stage;
  platforms: string[];
  /** When it should go out (epoch ms). */
  dueAt: number | null;
  /** Minutes before `dueAt` to remind; null for no reminder. */
  remindBefore: number | null;
  /** The `dueAt` a reminder already fired for, so one reminder fires once and a new due date re-arms it. */
  remindedFor: number | null;
  /** Set by Snooze: the reminder fires then instead of at its usual time. Cleared once it fires or the due time changes. */
  snoozedUntil?: number | null;
  order: number;
}

export const isStage = (s: string): s is Stage => (STAGES as readonly string[]).includes(s);
export const isRemindOption = (n: number): boolean => (REMIND_OPTIONS as readonly number[]).includes(n);

export const cleanTitle = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
export const cleanNotes = (s: string): string => s.slice(0, NOTES_MAX);
/** Known platforms only, each once, in the page's order. */
export const cleanPlatforms = (list: readonly string[]): string[] => PLATFORMS.filter((p) => list.includes(p));

/** When the reminder fires, or null if there is no due time or no reminder. A snooze moves it to the snoozed time. */
export function fireAt(c: Pick<ContentCard, 'dueAt' | 'remindBefore' | 'snoozedUntil'>): number | null {
  if (c.dueAt === null || c.remindBefore === null) return null;
  return c.snoozedUntil ?? c.dueAt - c.remindBefore * 60e3;
}

/** The latest a snooze can reach: a year out, so a typo can't hide a reminder for good. */
export const SNOOZE_MAX_MS = 366 * 86400e3;

/** A piece that is posted never reminds; one already reminded for its current due time doesn't either. */
const armed = (c: ContentCard): boolean => c.stage !== 'posted' && fireAt(c) !== null && c.remindedFor !== c.dueAt;

/** Reminders whose time has come and that have not fired: on a fresh start these are the ones missed while the app was closed. */
export const dueReminders = <C extends ContentCard>(cards: readonly C[], now: number): C[] =>
  cards.filter((c) => armed(c) && (fireAt(c) as number) <= now).sort((a, b) => (fireAt(a) as number) - (fireAt(b) as number));

/** The reminders that will fire within `horizonMs`, soonest first, for timers to wait on. */
export const upcomingReminders = <C extends ContentCard>(cards: readonly C[], now: number, horizonMs: number): { card: C; at: number }[] =>
  cards
    .filter(armed)
    .map((card) => ({ card, at: fireAt(card) as number }))
    .filter((r) => r.at > now && r.at - now <= horizonMs)
    .sort((a, b) => a.at - b.at);

export type DueState = 'none' | 'posted' | 'overdue' | 'soon' | 'later';

export function dueState(c: Pick<ContentCard, 'dueAt' | 'stage'>, now: number): DueState {
  if (c.stage === 'posted') return 'posted';
  if (c.dueAt === null) return 'none';
  return c.dueAt < now ? 'overdue' : c.dueAt - now <= SOON_MS ? 'soon' : 'later';
}

/** The cards in each stage, in the order you arranged them (ties by due time, then title). */
export function byStage<C extends ContentCard>(cards: readonly C[]): Record<Stage, C[]> {
  const out = Object.fromEntries(STAGES.map((s) => [s, [] as C[]])) as Record<Stage, C[]>;
  for (const c of cards) out[c.stage].push(c);
  for (const s of STAGES) out[s].sort((a, b) => a.order - b.order || (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) || a.title.localeCompare(b.title));
  return out;
}

/** A stage's ids after `id` is dropped before `before` (or last when null or unknown), in their new order. */
export function reorder(stageCards: readonly { _id: string }[], id: string, before: string | null): string[] {
  const ids = stageCards.map((c) => c._id).filter((x) => x !== id);
  const at = before === null ? -1 : ids.indexOf(before);
  ids.splice(at < 0 ? ids.length : at, 0, id);
  return ids;
}

/**
 * The cards as they will be once `id` is dropped in `stage` before `before` (last when null): the card takes the stage
 * and the stage is renumbered 0, 1, 2… the way convex/content.ts move does, so the page can show the move at once.
 */
export function applyMove<C extends ContentCard>(cards: readonly C[], id: string, stage: Stage, before: string | null): C[] {
  const there = cards.filter((c) => c.stage === stage && c._id !== id).sort((a, b) => a.order - b.order);
  const ids = reorder(there.concat(cards.filter((c) => c._id === id)), id, before);
  const order = new Map(ids.map((x, i) => [x, i]));
  return cards.map((c) => (c._id === id ? { ...c, stage, order: order.get(id) as number } : c.stage === stage ? { ...c, order: order.get(c._id) as number } : c));
}

/** A local `datetime-local` input value (YYYY-MM-DDTHH:mm) for an epoch time; empty for none. */
export function toInputValue(ms: number | null): string {
  if (ms === null) return '';
  const d = new Date(ms), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** The epoch time of a `datetime-local` value, or null if it is empty or not a date. */
export function fromInputValue(value: string): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * A piece's title and notes from an agent's draft: the first line is the title (a leading "#", "**" or "Title:" is
 * dropped) and the rest is the draft. Cut to the page's limits. Null when there is nothing to save.
 */
export function draftFromReply(reply: string): { title: string; notes: string } | null {
  const lines = reply.replace(/\r\n?/g, '\n').split('\n');
  const first = lines.findIndex((l) => l.trim());
  if (first < 0) return null;
  const title = cleanTitle(lines[first]!.replace(/^\s*(#{1,6}\s+|title\s*:\s*)/i, '').replace(/^\*\*(.*)\*\*$/, '$1').replace(/^["“](.*)["”]$/, '$1'));
  if (!title) return null;
  return { title, notes: cleanNotes(lines.slice(first + 1).join('\n').trim()) };
}
