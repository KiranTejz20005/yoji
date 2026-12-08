import { describe, expect, it } from 'vitest';
import {
  addTask, agenda, buildRoadmap, catchUp, cleanInput, dayDate, editTask, extractJson, fitToDeadline, setDayDue, parseOutline, parsePhaseDays, phaseProgress, removeTask, renameRoadmap, restoreRoadmaps, roadmapProgress, serializeRoadmaps,
  setDayDone, shareDays, toggleTask, withPhaseDays, type Roadmap,
} from './roadmap';

const input = cleanInput({ topic: ' Rust ', weeks: 2, minutesPerDay: 60, tasksPerDay: 3, startDate: '2026-03-02' }, '2026-03-02')!;
const outline = { title: 'Rust', summary: 'Learn it.', phases: [{ title: 'Basics', summary: 'a', days: 7 }, { title: 'Projects', summary: 'b', days: 7 }] };
const day = (n: number) => ({ focus: `f${n}`, tasks: [{ text: `a${n}`, minutes: 20 }, { text: `b${n}`, minutes: 40 }] });
const planned = (): Roadmap => {
  let r = buildRoadmap(input, outline, 'r1', 1);
  for (const p of r.phases) {
    const parsed = parsePhaseDays(JSON.stringify({ days: Array.from({ length: p.endDay - p.startDay + 1 }, (_, k) => day(p.startDay + k)) }), p);
    if (!parsed.ok) throw new Error(parsed.error);
    r = withPhaseDays(r, p.id, parsed.value);
  }
  return r;
};

describe('cleanInput', () => {
  it('needs a topic and snaps the rest to what the form offers', () => {
    expect(cleanInput({ topic: '   ' }, '2026-01-01')).toBeNull();
    expect(cleanInput({ topic: 'Go', weeks: 7, minutesPerDay: 80, level: 'wizard' as never, startDate: 'soon' }, '2026-01-01')).toEqual({
      topic: 'Go', goal: '', level: 'beginner', weeks: 8, minutesPerDay: 90, tasksPerDay: 2, startDate: '2026-01-01',
    });
  });
});

describe('extractJson', () => {
  it('finds the object in prose and fences, and braces inside strings', () => {
    expect(extractJson('Sure!\n```json\n{"a": "x } y", "b": {"c": 1}}\n```\nDone.')).toEqual({ a: 'x } y', b: { c: 1 } });
    expect(extractJson('no json here')).toBeNull();
    expect(extractJson('{broken')).toBeNull();
  });
});

describe('shareDays', () => {
  it('always adds up to the total, every phase getting a day', () => {
    for (const [w, total] of [[[3, 3, 3], 14], [[1, 1, 1, 1], 4], [[50, 1], 14], [[0, NaN], 10], [[2, 2, 2, 2, 2, 2, 2, 2, 2], 5]] as [number[], number][]) {
      const out = shareDays(w, total);
      expect(out.reduce((a, b) => a + b, 0)).toBe(total);
      expect(Math.min(...out)).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('parseOutline', () => {
  it('fits the phases to the days and drops untitled ones', () => {
    const r = parseOutline('{"title":"T","summary":"S","phases":[{"title":"A","summary":"x","days":3},{"title":"","days":9},{"title":"B","days":3}]}', 14);
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.value.phases.map((p) => p.days)).toEqual([7, 7]);
    expect(parseOutline('{"phases":[]}', 14)).toMatchObject({ ok: false });
    expect(parseOutline('hello', 14)).toMatchObject({ ok: false });
  });
});

describe('parsePhaseDays', () => {
  const phase = { id: 'p1', startDay: 8, endDay: 9 };
  it('numbers the days from the phase and gives every task an id', () => {
    const r = parsePhaseDays(JSON.stringify({ days: [day(0), day(0), day(0)] }), phase);
    expect(r).toMatchObject({ ok: true });
    if (r.ok) {
      expect(r.value.map((d) => d.n)).toEqual([8, 9]);
      expect(r.value[0].tasks.map((t) => t.id)).toEqual(['p1-d8-t1', 'p1-d8-t2']);
    }
  });
  it('refuses a plan with a short phase or a day without tasks', () => {
    expect(parsePhaseDays(JSON.stringify({ days: [day(1)] }), phase)).toMatchObject({ ok: false });
    expect(parsePhaseDays(JSON.stringify({ days: [day(1), { focus: 'x', tasks: [{ text: ' ' }] }] }), phase)).toMatchObject({ ok: false, error: expect.stringContaining('day 9') });
  });
  it('keeps task minutes in range', () => {
    const r = parsePhaseDays(JSON.stringify({ days: [{ tasks: [{ text: 'a', minutes: 9999 }, { text: 'b', minutes: 'x' }] }, day(1)] }), phase);
    if (r.ok) expect(r.value[0].tasks.map((t) => t.minutes)).toEqual([240, 30]);
    else throw new Error(r.error);
  });
});

describe('progress', () => {
  it('counts tasks, and a phase that is not planned yet as empty', () => {
    const r = buildRoadmap(input, outline, 'r1', 1);
    expect(r.phases.map((p) => [p.startDay, p.endDay])).toEqual([[1, 7], [8, 14]]);
    expect(phaseProgress(r.phases[0])).toMatchObject({ planned: false, tasks: 0, ratio: 0 });
    expect(roadmapProgress(r, '2026-03-02')).toMatchObject({ tasks: 0, ratio: 0, complete: false });
  });

  it('tells where today falls', () => {
    const r = planned();
    expect(roadmapProgress(r, '2026-03-01')).toMatchObject({ state: 'upcoming', dayNumber: 0, behind: 0, streak: 0 });
    expect(roadmapProgress(r, '2026-03-02')).toMatchObject({ state: 'active', dayNumber: 1 });
    expect(roadmapProgress(r, '2026-03-15')).toMatchObject({ state: 'active', dayNumber: 14 });
    expect(roadmapProgress(r, '2026-03-16')).toMatchObject({ state: 'finished', dayNumber: 14 });
  });

  it('counts the days behind and the streak, which survives an unfinished today', () => {
    let r = planned();
    for (const n of [1, 2, 3]) r = setDayDone(r, n, true);
    expect(roadmapProgress(r, '2026-03-05')).toMatchObject({ dayNumber: 4, daysDone: 3, behind: 0, streak: 3 });
    expect(roadmapProgress(r, '2026-03-07')).toMatchObject({ dayNumber: 6, behind: 2, streak: 0 });
    r = toggleTask(r, 'p1-d4-t1');
    expect(roadmapProgress(r, '2026-03-05')).toMatchObject({ behind: 0, streak: 3 });
    r = toggleTask(r, 'p1-d4-t2');
    expect(roadmapProgress(r, '2026-03-05')).toMatchObject({ streak: 4, daysDone: 4 });
  });

  it('is complete when every planned task is done', () => {
    let r = planned();
    for (let n = 1; n <= 14; n++) r = setDayDone(r, n, true);
    expect(roadmapProgress(r, '2026-03-20')).toMatchObject({ ratio: 1, complete: true, streak: 14 });
    r = setDayDone(r, 14, false);
    expect(roadmapProgress(r, '2026-03-20')).toMatchObject({ complete: false, streak: 0 });
  });

});

describe('deadlines', () => {
  it('start one a day from the start date', () => {
    const r = planned();
    expect(r.schedule).toHaveLength(14);
    expect([dayDate(r, 1), dayDate(r, 14)]).toEqual(['2026-03-02', '2026-03-15']);
  });

  it('give an agenda: overdue, due today, and the next one coming', () => {
    const r = planned();
    expect(agenda(r, '2026-03-01')).toMatchObject({ overdue: [], today: [], next: { n: 1 } });
    expect(agenda(r, '2026-03-04')).toMatchObject({ overdue: [{ n: 1 }, { n: 2 }], today: [{ n: 3 }], next: null });
    const rest = setDayDue(r, 4, '2026-03-09'); // a gap in the rhythm: nothing is due on the 6th
    expect(agenda(rest, '2026-03-06')).toMatchObject({ today: [], next: { n: 4 } });
    expect(agenda(setDayDone(r, 1, true), '2026-03-04').overdue.map((i) => i.n)).toEqual([2]);
  });

  it('move a day and everything after it, never before the day ahead', () => {
    const r = planned(), moved = setDayDue(r, 5, '2026-03-10');
    expect(moved.schedule.slice(3, 8)).toEqual(['2026-03-05', '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13']);
    expect(setDayDue(r, 5, '2026-02-01').schedule[4]).toBe('2026-03-05');
    expect(setDayDue(r, 5, 'later')).toBe(r);
    expect(r.schedule[4]).toBe('2026-03-06'); // not changed in place
  });

  it('count days behind and the streak by their deadlines', () => {
    let r = planned();
    for (const n of [1, 2, 3]) r = setDayDone(r, n, true);
    expect(roadmapProgress(r, '2026-03-05')).toMatchObject({ behind: 0, streak: 3, dayNumber: 4 });
    expect(roadmapProgress(r, '2026-03-07')).toMatchObject({ behind: 2, streak: 0, dayNumber: 6 });
    const later = setDayDue(r, 4, '2026-03-09'); // days 4 to 8 now fall after the 9th
    expect(roadmapProgress(later, '2026-03-07')).toMatchObject({ behind: 0, streak: 3 });
  });

  it('catch up brings the first open day to today', () => {
    let r = planned();
    for (const n of [1, 2]) r = setDayDone(r, n, true);
    const c = catchUp(r, '2026-03-10');
    expect(c.schedule[2]).toBe('2026-03-10');
    expect(c.schedule[13]).toBe('2026-03-21');
    expect(c.schedule.slice(0, 2)).toEqual(r.schedule.slice(0, 2));
    expect(catchUp(r, '2026-03-04')).toBe(r);
  });

  it('fit the open days between today and a final deadline', () => {
    let r = planned();
    for (const n of [1, 2, 3, 4]) r = setDayDone(r, n, true);
    const f = fitToDeadline(r, '2026-03-30', '2026-03-10');
    expect(f.schedule.slice(0, 4)).toEqual(r.schedule.slice(0, 4));
    expect(f.schedule[4]).toBe('2026-03-10');
    expect(f.schedule[13]).toBe('2026-03-30');
    expect(f.schedule.every((d, k) => k === 0 || d >= f.schedule[k - 1])).toBe(true);
    expect(fitToDeadline(r, '2026-03-05', '2026-03-10').schedule[13]).toBe('2026-03-10'); // a deadline already past: all due today
  });
});

describe('editing', () => {
  const tasks = (r: Roadmap, n: number) => r.phases.flatMap((p) => p.days).find((d) => d.n === n)!.tasks;
  it('renames, and ignores a blank name', () => {
    const r = planned();
    expect(renameRoadmap(r, '  New  name ').title).toBe('New name');
    expect(renameRoadmap(r, '   ')).toBe(r);
  });
  it('rewrites a task, keeping its tick, and ignores blank text', () => {
    let r = toggleTask(planned(), 'p1-d1-t1', true);
    r = editTask(r, 'p1-d1-t1', { text: 'Read chapter 2', minutes: 45 });
    expect(tasks(r, 1)[0]).toMatchObject({ text: 'Read chapter 2', minutes: 45, done: true });
    expect(editTask(r, 'p1-d1-t1', { text: ' ' })).toBe(r);
    expect(editTask(r, 'p1-d1-t1', { minutes: 9999 })).not.toBe(r);
    expect(tasks(editTask(r, 'p1-d1-t1', { minutes: 9999 }), 1)[0].minutes).toBe(240);
  });
  it('adds a task with a fresh id, and removes one but never the last', () => {
    let r = addTask(planned(), 2, 'Extra');
    expect(tasks(r, 2).map((k) => k.id)).toEqual(['p1-d2-t1', 'p1-d2-t2', 'p1-d2-t3']);
    expect(tasks(r, 2)[2]).toMatchObject({ text: 'Extra', done: false });
    r = removeTask(r, 'p1-d2-t2');
    expect(addTask(r, 2, 'More')).toBeDefined();
    expect(new Set(tasks(addTask(r, 2, 'More'), 2).map((k) => k.id)).size).toBe(3);
    r = removeTask(removeTask(r, 'p1-d2-t1'), 'p1-d2-t3');
    expect(tasks(r, 2)).toHaveLength(1);
    expect(addTask(planned(), 2, '  ')).toBeDefined();
    expect(restoreRoadmaps(serializeRoadmaps([r]))).toEqual([r]);
  });
});

describe('storage', () => {
  it('round-trips, and drops damaged data instead of failing', () => {
    let r = planned();
    r = toggleTask(r, 'p1-d1-t1', true);
    const back = restoreRoadmaps(serializeRoadmaps([r]));
    expect(back).toEqual([r]);
    const moved = setDayDue(r, 3, '2026-03-20');
    expect(restoreRoadmaps(serializeRoadmaps([moved]))[0].schedule).toEqual(moved.schedule);
    const { schedule: _gone, ...old } = r;
    expect(restoreRoadmaps(JSON.stringify({ version: 1, roadmaps: [old] }))[0].schedule).toEqual(r.schedule);
    expect(restoreRoadmaps(JSON.stringify({ version: 1, roadmaps: [{ ...r, schedule: [...r.schedule].reverse() }] }))[0].schedule).toEqual(r.schedule);
    expect(restoreRoadmaps(null)).toEqual([]);
    expect(restoreRoadmaps('not json')).toEqual([]);
    expect(restoreRoadmaps(JSON.stringify({ version: 2, roadmaps: [r] }))).toEqual([]);
    expect(restoreRoadmaps(JSON.stringify({ version: 1, roadmaps: [{ ...r, startDate: 'x' }, { ...r, phases: [] }, r] }))).toHaveLength(1);
  });
});
