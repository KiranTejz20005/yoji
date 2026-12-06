import { describe, expect, it } from 'vitest';
import { parseWhen, snoozeOptions } from './naturalTime';

// Sunday 6 December 2026, 06:41 local.
const NOW = new Date(2026, 11, 6, 6, 41).getTime();
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const p = (s: string) => parseWhen(s, NOW);

describe('parseWhen', () => {
  it('reads a day and a time', () => {
    expect(p('tomorrow 5pm')).toBe(at(2026, 12, 7, 17));
    expect(p('tomorrow at 5:30 pm')).toBe(at(2026, 12, 7, 17, 30));
    expect(p('today 8pm')).toBe(at(2026, 12, 6, 20));
    expect(p('tomorrow')).toBe(at(2026, 12, 7, 9));
    expect(p('tonight')).toBe(at(2026, 12, 6, 20));
    expect(p('tomorrow morning')).toBe(at(2026, 12, 7, 9));
    expect(p('tomorrow noon')).toBe(at(2026, 12, 7, 12));
    expect(p('tomorrow 17:45')).toBe(at(2026, 12, 7, 17, 45));
  });
  it('reads relative times from now', () => {
    expect(p('in 2 hours')).toBe(NOW + 2 * 3600e3);
    expect(p('in 30 min')).toBe(NOW + 30 * 60e3);
    expect(p('in an hour')).toBe(NOW + 3600e3);
    expect(p('in half an hour')).toBe(NOW + 1800e3);
    expect(p('in 3 days')).toBe(NOW + 3 * 86400e3);
    expect(p('in 1 hour 30 min')).toBe(NOW + 5400e3);
    expect(p('now')).toBe(NOW);
  });
  it('reads weekdays, never in the past', () => {
    expect(p('fri')).toBe(at(2026, 12, 11, 9));
    expect(p('friday 3pm')).toBe(at(2026, 12, 11, 15));
    expect(p('fri 9')).toBe(at(2026, 12, 11, 9));
    expect(p('next mon')).toBe(at(2026, 12, 7, 9));
    expect(p('sunday 5pm')).toBe(at(2026, 12, 6, 17));
    expect(p('sunday 6am')).toBe(at(2026, 12, 13, 6));
    expect(p('next sunday')).toBe(at(2026, 12, 13, 9));
  });
  it('reads a time on its own as the next time it comes round', () => {
    expect(p('5pm')).toBe(at(2026, 12, 6, 17));
    expect(p('6am')).toBe(at(2026, 12, 7, 6));
    expect(p('at 17:30')).toBe(at(2026, 12, 6, 17, 30));
  });
  it('reads calendar dates, rolling a passed one to next year', () => {
    expect(p('dec 12 3:30pm')).toBe(at(2026, 12, 12, 15, 30));
    expect(p('12 dec')).toBe(at(2026, 12, 12, 9));
    expect(p('december 25th 8am')).toBe(at(2026, 12, 25, 8));
    expect(p('jan 5')).toBe(at(2027, 1, 5, 9));
    expect(p('2026-12-20 10:00')).toBe(at(2026, 12, 20, 10));
    expect(p('2026-12-20')).toBe(at(2026, 12, 20, 9));
  });
  it('returns null for what it does not understand', () => {
    for (const s of ['', 'soonish', 'banana 5pm', '25pm', 'tomorrow 13pm', 'feb 31', 'in x hours']) expect(p(s)).toBeNull();
  });
});

describe('snoozeOptions', () => {
  it('offers 10 minutes, an hour and tomorrow morning', () => {
    expect(snoozeOptions(NOW)).toEqual([{ id: 'min10', at: NOW + 600e3 }, { id: 'hour1', at: NOW + 3600e3 }, { id: 'tomorrow', at: at(2026, 12, 7, 9) }]);
  });
});
