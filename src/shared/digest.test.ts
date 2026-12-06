import { describe, expect, it } from 'vitest';
import { digestCounts, digestDayKey, digestDue, digestEmpty, validDigestTime } from './digest';
import type { ContentCard } from './contentPlan';

const NOW = new Date(2026, 11, 6, 8, 30).getTime();
const card = (over: Partial<ContentCard>): ContentCard => ({ _id: 'a', title: 'A', notes: '', stage: 'idea', platforms: [], dueAt: null, remindBefore: 60, remindedFor: null, order: 0, ...over });

describe('digest', () => {
  it('counts content due later today and overdue, never posted or undated', () => {
    const c = digestCounts(null, [
      card({ dueAt: NOW + 3600e3 }), card({ dueAt: NOW - 3600e3 }), card({ dueAt: NOW + 3 * 86400e3 }), card({}), card({ dueAt: NOW + 1000, stage: 'posted' }),
    ], NOW);
    expect(c).toEqual({ sessions: 0, overdue: 0, content: 1, contentOverdue: 1 });
    expect(digestEmpty(c)).toBe(false);
    expect(digestEmpty(digestCounts(null, [], NOW))).toBe(true);
  });
  it('is due once its time has come, once a day', () => {
    expect(digestDue('08:30', NOW - 60e3, undefined)).toBe(false);
    expect(digestDue('08:30', NOW, undefined)).toBe(true);
    expect(digestDue('08:30', NOW + 5 * 3600e3, undefined)).toBe(true);
    expect(digestDue('08:30', NOW, digestDayKey(NOW))).toBe(false);
    expect(digestDue('08:30', NOW, digestDayKey(NOW - 86400e3))).toBe(true);
  });
  it('accepts only HH:MM times', () => {
    expect(['00:00', '08:30', '23:59'].every(validDigestTime)).toBe(true);
    expect(['', '8:30', '24:00', '08:60', 5].some(validDigestTime)).toBe(false);
  });
});
