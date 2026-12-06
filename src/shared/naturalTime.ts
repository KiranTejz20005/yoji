// Natural-language times for reminders and snooze: "tomorrow 5pm", "in 2 hours", "fri 9", "dec 12 3:30pm". Pure and in
// local time, so the Content page, snooze and the agent read the same words the same way. English only: anything it
// doesn't understand returns null and the caller keeps the exact-time field.

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const UNIT_MS: Record<string, number> = { m: 60e3, h: 3600e3, d: 86400e3, w: 7 * 86400e3 };
/** Hour a bare day gets, and what the times of day mean. */
export const DEFAULT_HOUR = 9;
const DAYPARTS: Record<string, [number, number]> = { morning: [9, 0], noon: [12, 0], afternoon: [14, 0], evening: [18, 0], tonight: [20, 0], night: [20, 0], eod: [17, 0], midnight: [0, 0] };

const startOfDay = (ms: number): Date => new Date(new Date(ms).setHours(0, 0, 0, 0));

/** "5pm", "5:30 pm", "17:30", "at 9": [hour, minute] and the text without it. */
function takeTime(s: string): { at: [number, number] | null; rest: string } {
  const dayWord = /(?:mon|tue|wed|thu|fri|sat|sun|today|tomorrow|tmr|tmrw)\w*$/;
  for (const m of s.matchAll(/(?:^|\s)(at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?(?=\s|$)/g)) {
    const before = s.slice(0, m.index).trim();
    // A bare number is a time only after "at", alone, or right after a day word; "dec 12" and "in 5" keep theirs.
    const sure = m[1] || m[3] || m[4] || before === '' && !/\s/.test(s.trim()) || dayWord.test(before);
    if (!sure) continue;
    let h = Number(m[2]);
    const min = m[3] ? Number(m[3]) : 0, mer = m[4]?.[0];
    if (min > 59) return { at: null, rest: s };
    if (mer) {
      if (h < 1 || h > 12) return { at: null, rest: s };
      h = (h % 12) + (mer === 'p' ? 12 : 0);
    } else if (h > 23) return { at: null, rest: s };
    return { at: [h, min], rest: (s.slice(0, m.index) + ' ' + s.slice((m.index ?? 0) + m[0].length)).trim() };
  }
  for (const [word, at] of Object.entries(DAYPARTS)) {
    const re = new RegExp(`(?:^|\\s)(?:in the |this )?${word}(?=\\s|$)`);
    const w = re.exec(s);
    if (w) return { at, rest: (s.slice(0, w.index) + ' ' + s.slice(w.index + w[0].length)).trim() };
  }
  return { at: null, rest: s };
}

/**
 * The time `input` names, as epoch ms, or null. A day without a time is 9:00; a time without a day is the next time it
 * comes round; "in 2 hours" counts from `now`. Always in the future for relative words, never rolls a past date forward.
 */
export function parseWhen(input: string, now = Date.now()): number | null {
  const s = input.toLowerCase().replace(/[,.]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s === 'now') return now;
  const rel = /^in (an?|\d+(?:\.\d+)?|half an?) ?(min(?:ute)?s?|m|h(?:ou)?rs?|hours?|days?|d|weeks?|w)(?: (?:and )?(?:(\d+) ?(min(?:ute)?s?|m)))?$/.exec(s);
  if (rel) {
    const n = rel[1]!.startsWith('half') ? 0.5 : /^an?$/.test(rel[1]!) ? 1 : Number(rel[1]);
    const unit = UNIT_MS[rel[2]![0] === 'm' ? 'm' : rel[2]![0]!];
    if (unit === undefined || !Number.isFinite(n)) return null;
    return Math.round(now + n * unit + (rel[3] ? Number(rel[3]) * 60e3 : 0));
  }
  const { at, rest } = takeTime(s);
  const day = startOfDay(now);
  let target: Date | null = null, explicitDay = true;
  const words = rest.split(' ').filter((w) => w && w !== 'on' && w !== 'at' && w !== 'the' && w !== 'of');
  const w0 = words[0] ?? '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(w0);
  if (words.length === 0) { target = day; explicitDay = false; }
  else if (words.length === 1 && /^(today|tonight)$/.test(w0)) target = day;
  else if (words.length === 1 && /^(tomorrow|tmr|tmrw|tom)$/.test(w0)) target = new Date(day.getTime() + 86400e3);
  else if (words.length === 1 && iso) target = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  else {
    const next = words[0] === 'next', name = (next ? words[1] : words[0]) ?? '';
    const dow = WEEKDAYS.findIndex((d) => name.startsWith(d) && (name.length === 3 || 'sunday monday tuesday wednesday thursday friday saturday'.split(' ')[WEEKDAYS.indexOf(d)]!.startsWith(name)));
    if (dow >= 0 && words.length === (next ? 2 : 1)) {
      let add = (dow - day.getDay() + 7) % 7;
      if (next && add === 0) add = 7;
      else if (next && add < 7) add += 0;
      target = new Date(day.getTime() + add * 86400e3);
      // Today's weekday with a time already gone means next week.
      if (add === 0 && at && day.getTime() + (at[0] * 60 + at[1]) * 60e3 <= now) target = new Date(day.getTime() + 7 * 86400e3);
    } else {
      // "dec 12", "12 dec", "december 12th"
      const clean = words.map((w) => w.replace(/(\d)(st|nd|rd|th)$/, '$1'));
      const mi = clean.findIndex((w) => w.length >= 3 && MONTHS.some((m) => w.startsWith(m)));
      const di = clean.findIndex((w) => /^\d{1,2}$/.test(w));
      if (mi >= 0 && di >= 0 && clean.length === 2) {
        const month = MONTHS.findIndex((m) => clean[mi]!.startsWith(m)), date = Number(clean[di]);
        let d = new Date(day.getFullYear(), month, date);
        if (d.getMonth() !== month) return null;
        if (d.getTime() < day.getTime()) d = new Date(day.getFullYear() + 1, month, date);
        target = d;
      }
    }
  }
  if (!target) return null;
  const [h, m] = at ?? (explicitDay ? [DEFAULT_HOUR, 0] : [0, 0]);
  const out = new Date(target.getFullYear(), target.getMonth(), target.getDate(), h, m).getTime();
  // A time on its own ("5pm") that has passed today is tomorrow's.
  if (!explicitDay) return out > now ? out : out + 86400e3;
  // "today" with a bare default time that has passed is no use as a reminder: leave it, the caller can say it is in the past.
  return out;
}

/** Quick snooze choices: label key suffix and when, from `now`. "Tomorrow" is 9:00 the next morning. */
export function snoozeOptions(now = Date.now()): { id: 'min10' | 'hour1' | 'tomorrow'; at: number }[] {
  return [
    { id: 'min10', at: now + 10 * 60e3 },
    { id: 'hour1', at: now + 3600e3 },
    { id: 'tomorrow', at: parseWhen('tomorrow 9am', now) as number },
  ];
}
