import { describe, expect, it } from 'vitest';
import { applyMove, byStage, cleanPlatforms, cleanTitle, draftFromReply, dueReminders, dueState, fireAt, fromInputValue, reorder, toInputValue, upcomingReminders, type ContentCard } from './contentPlan';

const H = 3600e3;
const card = (over: Partial<ContentCard> = {}): ContentCard => ({ _id: 'a', title: 'A', notes: '', stage: 'idea', platforms: [], dueAt: null, remindBefore: 60, remindedFor: null, order: 0, ...over });

describe('reminders', () => {
  it('fire the chosen time before the due time, and never without both', () => {
    expect(fireAt(card({ dueAt: 10 * H, remindBefore: 60 }))).toBe(9 * H);
    expect(fireAt(card({ dueAt: 10 * H, remindBefore: 0 }))).toBe(10 * H);
    expect(fireAt(card({ dueAt: null }))).toBeNull();
    expect(fireAt(card({ dueAt: 10 * H, remindBefore: null }))).toBeNull();
  });

  it('are due once their time has come, including ones missed while the app was closed', () => {
    const c = card({ dueAt: 10 * H });
    expect(dueReminders([c], 9 * H - 1)).toEqual([]);
    expect(dueReminders([c], 9 * H)).toEqual([c]);
    expect(dueReminders([c], 50 * H)).toEqual([c]);
  });

  it('fire once per due time, and a new due time arms them again', () => {
    expect(dueReminders([card({ dueAt: 10 * H, remindedFor: 10 * H })], 20 * H)).toEqual([]);
    expect(dueReminders([card({ dueAt: 30 * H, remindedFor: 10 * H })], 40 * H)).toHaveLength(1);
  });

  it('skip posted pieces', () => {
    expect(dueReminders([card({ dueAt: 10 * H, stage: 'posted' })], 20 * H)).toEqual([]);
    expect(upcomingReminders([card({ dueAt: 10 * H, stage: 'posted' })], 0, 100 * H)).toEqual([]);
  });

  it('list what is coming inside the horizon, soonest first', () => {
    const a = card({ _id: 'a', dueAt: 20 * H }), b = card({ _id: 'b', dueAt: 12 * H }), far = card({ _id: 'c', dueAt: 500 * H });
    expect(upcomingReminders([a, b, far], 0, 36 * H).map((r) => r.card._id)).toEqual(['b', 'a']);
  });
});

describe('dueState', () => {
  it('tells overdue, soon, later, none and posted apart', () => {
    expect(dueState({ dueAt: 5 * H, stage: 'editing' }, 6 * H)).toBe('overdue');
    expect(dueState({ dueAt: 10 * H, stage: 'editing' }, 6 * H)).toBe('soon');
    expect(dueState({ dueAt: 100 * H, stage: 'editing' }, 6 * H)).toBe('later');
    expect(dueState({ dueAt: null, stage: 'editing' }, 6 * H)).toBe('none');
    expect(dueState({ dueAt: 5 * H, stage: 'posted' }, 6 * H)).toBe('posted');
  });
});

describe('board', () => {
  it('groups by stage in the arranged order', () => {
    const g = byStage([card({ _id: 'x', order: 2 }), card({ _id: 'y', order: 1 }), card({ _id: 'z', stage: 'editing' })]);
    expect(g.idea.map((c) => c._id)).toEqual(['y', 'x']);
    expect(g.editing.map((c) => c._id)).toEqual(['z']);
    expect(g.posted).toEqual([]);
  });

  it('reorders a drop before a card, at the end, and across stages', () => {
    const list = [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }];
    expect(reorder(list, 'c', 'a')).toEqual(['c', 'a', 'b']);
    expect(reorder(list, 'a', null)).toEqual(['b', 'c', 'a']);
    expect(reorder(list, 'n', 'b')).toEqual(['a', 'n', 'b', 'c']);
    expect(reorder(list, 'a', 'missing')).toEqual(['b', 'c', 'a']);
  });
});

describe('applyMove', () => {
  const list = [card({ _id: 'a', order: 0 }), card({ _id: 'b', order: 1 }), card({ _id: 'c', stage: 'editing', order: 0 })];
  const ids = (cards: ContentCard[], stage: string) => cards.filter((c) => c.stage === stage).sort((x, y) => x.order - y.order).map((c) => c._id);

  it('moves a card across stages before another, and renumbers the stage it lands in', () => {
    const out = applyMove(list, 'a', 'editing', 'c');
    expect(ids(out, 'editing')).toEqual(['a', 'c']);
    expect(out.find((c) => c._id === 'c')?.order).toBe(1);
    expect(ids(out, 'idea')).toEqual(['b']);
  });

  it('reorders within a stage and drops last when there is no target', () => {
    expect(ids(applyMove(list, 'a', 'idea', null), 'idea')).toEqual(['b', 'a']);
    expect(ids(applyMove(list, 'b', 'idea', 'a'), 'idea')).toEqual(['b', 'a']);
  });

  it('leaves the input untouched', () => {
    applyMove(list, 'a', 'posted', null);
    expect(list[0]).toMatchObject({ stage: 'idea', order: 0 });
  });
});

describe('cleaning', () => {
  it('trims titles and keeps known platforms once, in order', () => {
    expect(cleanTitle('  a \n  b ')).toBe('a b');
    expect(cleanPlatforms(['youtube', 'bogus', 'x', 'youtube', 'threads'])).toEqual(['x', 'youtube', 'threads']);
  });

  it('round-trips a datetime-local value', () => {
    const ms = new Date(2026, 11, 5, 9, 30).getTime();
    expect(toInputValue(ms)).toBe('2026-12-05T09:30');
    expect(fromInputValue('2026-12-05T09:30')).toBe(ms);
    expect(fromInputValue('')).toBeNull();
    expect(fromInputValue('nope')).toBeNull();
    expect(toInputValue(null)).toBe('');
  });
});

describe('snoozed reminders', () => {
  it('fire at the snoozed time instead of the usual one', () => {
    const c = card({ dueAt: 10 * H, snoozedUntil: 12 * H });
    expect(fireAt(c)).toBe(12 * H);
    expect(dueReminders([c], 11 * H)).toEqual([]);
    expect(dueReminders([c], 12 * H)).toEqual([c]);
    expect(upcomingReminders([c], 0, 100 * H)).toEqual([{ card: c, at: 12 * H }]);
  });
});

describe('draftFromReply', () => {
  it('takes the first line as the title and the rest as the draft', () => {
    expect(draftFromReply('Title: Why we ship on Fridays\n\nBody line one.\nBody line two.')).toEqual({ title: 'Why we ship on Fridays', notes: 'Body line one.\nBody line two.' });
    expect(draftFromReply('\n\n## **Bold plan**\nText')).toEqual({ title: 'Bold plan', notes: 'Text' });
    expect(draftFromReply('Only a title')).toEqual({ title: 'Only a title', notes: '' });
  });
  it('is null for nothing, and cuts to the page limits', () => {
    expect(draftFromReply('  \n ')).toBeNull();
    expect(draftFromReply('#   ')).toBeNull();
    const long = draftFromReply(`${'t'.repeat(300)}\n${'n'.repeat(6000)}`)!;
    expect(long.title).toHaveLength(200);
    expect(long.notes).toHaveLength(5000);
  });
});
