// Roadmaps: a long-term learning plan, split into phases and then into days with a few tasks each, and the progress through it.
// The plan is written by the user's own local agent (Claude Code) in two steps (an outline, then each phase's days) and kept
// on this device. Everything here is pure: the prompts, reading the agent's JSON back safely, progress and streaks, storage.
import { daysBetween, plusDays } from './time';

export const LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
export type Level = (typeof LEVELS)[number];
/** The lengths a roadmap can be, in weeks, and the daily time budgets, in minutes. */
export const WEEK_OPTIONS = [2, 4, 8, 12] as const;
export const MINUTE_OPTIONS = [30, 60, 90, 120] as const;
/** Tasks a day: a roadmap asks for two or three, so several roadmaps can run side by side. */
export const TASK_OPTIONS = [2, 3] as const;
export const MAX_DAYS = 12 * 7;
export const MAX_PHASES = 8;
const MAX_ROADMAPS = 50;

export interface RoadmapTask { id: string; text: string; minutes: number; done: boolean }
export interface RoadmapDay { n: number; focus: string; tasks: RoadmapTask[] }
/** A stretch of days with one aim. Its `days` stay empty until the agent has planned them. */
export interface RoadmapPhase { id: string; title: string; summary: string; startDay: number; endDay: number; days: RoadmapDay[] }
export interface Roadmap {
  id: string;
  title: string;
  topic: string;
  goal: string;
  level: Level;
  minutesPerDay: number;
  tasksPerDay: number;
  totalDays: number;
  /** The first day of the plan, YYYY-MM-DD. */
  startDate: string;
  /** The deadline of each day, YYYY-MM-DD, index 0 for day 1. Starts one a day from startDate; the user moves them. */
  schedule: string[];
  summary: string;
  createdAt: number;
  phases: RoadmapPhase[];
}

export interface RoadmapInput { topic: string; goal: string; level: Level; weeks: number; minutesPerDay: number; tasksPerDay: number; startDate: string }

const clean = (s: unknown, max: number): string => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const isKey = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const nearest = <T extends number>(options: readonly T[], n: number): T => options.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a));

/** What the form sent, made safe: a topic is required; everything else falls back to something sensible. */
export function cleanInput(i: Partial<RoadmapInput>, today: string): RoadmapInput | null {
  const topic = clean(i.topic, 120);
  if (!topic) return null;
  return {
    topic,
    goal: clean(i.goal, 400),
    level: LEVELS.includes(i.level as Level) ? (i.level as Level) : 'beginner',
    weeks: nearest(WEEK_OPTIONS, Number(i.weeks) || 4),
    minutesPerDay: nearest(MINUTE_OPTIONS, Number(i.minutesPerDay) || 60),
    tasksPerDay: nearest(TASK_OPTIONS, Number(i.tasksPerDay) || 2),
    startDate: isKey(i.startDate) ? i.startDate : today,
  };
}

// ---- Prompts and the agent's answers ---------------------------------------------------------------------------------

const JSON_ONLY = 'Reply with one JSON object and nothing else: no prose before or after it, no markdown fences, no comments.';

/** Step one: the shape of the whole journey. */
export function outlinePrompt(i: RoadmapInput, languageLine: string): string {
  const days = i.weeks * 7;
  return [
    'You are an experienced learning coach designing a roadmap to mastery.',
    languageLine,
    `Topic: ${i.topic}`,
    i.goal ? `What the learner wants to reach: ${i.goal}` : 'The learner has not named a goal: aim for solid, practical competence.',
    `Starting level: ${i.level}`,
    `The plan runs ${days} days (${i.weeks} weeks) with about ${i.minutesPerDay} minutes of study a day, in ${i.tasksPerDay} tasks.`,
    '',
    `Split the ${days} days into 2 to ${MAX_PHASES} phases that build on each other, from foundations to applied, real work. Each phase gets a short title, a one or two sentence summary of what the learner can do by its end, and a number of days. The days of all phases must add up to exactly ${days}.`,
    JSON_ONLY,
    'Shape: {"title": string (a short name for this roadmap), "summary": string (two sentences on the journey), "phases": [{"title": string, "summary": string, "days": number}]}',
  ].join('\n');
}

/** Step two: the days of one phase, in the context of the whole roadmap. */
export function phasePrompt(r: Roadmap, phase: RoadmapPhase, languageLine: string): string {
  const count = phase.endDay - phase.startDay + 1;
  return [
    'You are an experienced learning coach writing the day-by-day plan of one phase of a learning roadmap.',
    languageLine,
    `Roadmap: ${r.title} (topic: ${r.topic}; starting level: ${r.level}; about ${r.minutesPerDay} minutes of study a day in ${r.tasksPerDay} tasks).`,
    r.goal ? `The learner's goal: ${r.goal}` : '',
    'All phases, in order:',
    ...r.phases.map((p, k) => `${k + 1}. ${p.title} (days ${p.startDay}-${p.endDay}): ${p.summary}`),
    '',
    `Write phase "${phase.title}": exactly ${count} days, numbered ${phase.startDay} to ${phase.endDay}. Every day has a short focus and exactly ${r.tasksPerDay} concrete tasks that together fit in the daily time. A task is something the learner can do and tick off today (read, watch, build, solve, write, review), named specifically, never "study more". Build on the days before; make every few days a review or a small practice project; keep the last day of the phase for a checkpoint that proves the phase's skills.`,
    JSON_ONLY,
    'Shape: {"days": [{"focus": string, "tasks": [{"text": string, "minutes": number}]}]} with one entry per day, in order.',
  ].filter((l) => l !== '').join('\n');
}

/** The first complete JSON object in the agent's reply, which may sit inside prose or a code fence. */
export function extractJson(text: string): unknown {
  const s = text.replace(/```(?:json)?/gi, '');
  for (let start = s.indexOf('{'); start >= 0; start = s.indexOf('{', start + 1)) {
    let depth = 0, inStr = false, esc = false;
    for (let k = start; k < s.length; k++) {
      const c = s[k];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try { return JSON.parse(s.slice(start, k + 1)); } catch { break; }
      }
    }
  }
  return null;
}

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Shares `total` days across weights, each phase getting at least one, the remainders going to the largest. */
export function shareDays(weights: number[], total: number): number[] {
  const n = Math.min(weights.length, total);
  const w = weights.slice(0, n).map((x) => Math.max(1, Number.isFinite(x) ? x : 1));
  const sum = w.reduce((a, b) => a + b, 0);
  const raw = w.map((x) => (x / sum) * (total - n));
  const out = raw.map((x) => 1 + Math.floor(x));
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((x, k) => ({ k, f: x - Math.floor(x) })).sort((a, b) => b.f - a.f || a.k - b.k);
  for (let k = 0; left > 0; k = (k + 1) % n, left--) out[order[k].k]++;
  return out;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** The outline from the agent's reply, with the phase lengths fitted to the roadmap's days. */
export function parseOutline(text: string, totalDays: number): Parsed<{ title: string; summary: string; phases: { title: string; summary: string; days: number }[] }> {
  const o = rec(extractJson(text));
  const list = Array.isArray(o?.phases) ? o.phases.map(rec).filter((p): p is Record<string, unknown> => !!p && !!clean(p.title, 100)) : [];
  if (!o || list.length < 1) return { ok: false, error: 'Claude’s outline had no phases.' };
  const phases = list.slice(0, MAX_PHASES), lengths = shareDays(phases.map((p) => Number(p.days)), totalDays);
  return {
    ok: true,
    value: {
      title: clean(o.title, 100),
      summary: clean(o.summary, 500),
      phases: lengths.map((days, k) => ({ title: clean(phases[k].title, 100), summary: clean(phases[k].summary, 300), days })),
    },
  };
}

/** The days of one phase from the agent's reply: every day needs tasks. Extra days are dropped; missing ones are an error. */
export function parsePhaseDays(text: string, phase: Pick<RoadmapPhase, 'id' | 'startDay' | 'endDay'>): Parsed<RoadmapDay[]> {
  const o = rec(extractJson(text)), count = phase.endDay - phase.startDay + 1;
  const raw = Array.isArray(o?.days) ? o.days : null;
  if (!raw) return { ok: false, error: 'Claude’s plan had no days.' };
  const days: RoadmapDay[] = [];
  for (const item of raw.slice(0, count)) {
    const d = rec(item), n = phase.startDay + days.length;
    const tasks = (Array.isArray(d?.tasks) ? d.tasks : [])
      .map(rec)
      .filter((t): t is Record<string, unknown> => !!t && !!clean(t.text, 200))
      .slice(0, 3)
      .map((t, k): RoadmapTask => ({ id: `${phase.id}-d${n}-t${k + 1}`, text: clean(t.text, 200), minutes: Math.min(240, Math.max(5, Math.round(Number(t.minutes)) || 30)), done: false }));
    if (!d || !tasks.length) return { ok: false, error: `Claude left day ${n} without tasks.` };
    days.push({ n, focus: clean(d.focus, 140), tasks });
  }
  if (days.length < count) return { ok: false, error: `Claude planned ${days.length} of ${count} days.` };
  return { ok: true, value: days };
}

/** A roadmap from the form and the outline, its phases waiting to be planned. */
export function buildRoadmap(i: RoadmapInput, o: { title: string; summary: string; phases: { title: string; summary: string; days: number }[] }, id: string, now: number): Roadmap {
  let at = 1;
  const phases = o.phases.map((p, k): RoadmapPhase => {
    const phase = { id: `p${k + 1}`, title: p.title, summary: p.summary, startDay: at, endDay: at + p.days - 1, days: [] };
    at += p.days;
    return phase;
  });
  return { id, title: o.title || i.topic, topic: i.topic, goal: i.goal, level: i.level, minutesPerDay: i.minutesPerDay, tasksPerDay: i.tasksPerDay, totalDays: i.weeks * 7, startDate: i.startDate, schedule: Array.from({ length: i.weeks * 7 }, (_, k) => plusDays(i.startDate, k)), summary: o.summary, createdAt: now, phases };
}

export const withPhaseDays = (r: Roadmap, phaseId: string, days: RoadmapDay[]): Roadmap => ({ ...r, phases: r.phases.map((p) => (p.id === phaseId ? { ...p, days } : p)) });

// ---- Progress ------------------------------------------------------------------------------------------------------

export const allDays = (r: Roadmap): RoadmapDay[] => r.phases.flatMap((p) => p.days);
export const dayDone = (d: RoadmapDay): boolean => d.tasks.length > 0 && d.tasks.every((t) => t.done);
/** The deadline of a day number. */
export const dayDate = (r: Roadmap, n: number): string => r.schedule[n - 1] ?? plusDays(r.startDate, n - 1);
/** The deadline of the whole roadmap: its last day's. */
export const endDate = (r: Roadmap): string => dayDate(r, r.totalDays);

export interface PhaseProgress { tasks: number; done: number; days: number; daysDone: number; ratio: number; planned: boolean }
export function phaseProgress(p: RoadmapPhase): PhaseProgress {
  const tasks = p.days.reduce((n, d) => n + d.tasks.length, 0), done = p.days.reduce((n, d) => n + d.tasks.filter((t) => t.done).length, 0);
  return { tasks, done, days: p.endDay - p.startDay + 1, daysDone: p.days.filter(dayDone).length, ratio: tasks ? done / tasks : 0, planned: p.days.length > 0 };
}

export interface Progress {
  tasks: number;
  done: number;
  /** Tasks done over tasks planned, 0 to 1. */
  ratio: number;
  daysDone: number;
  totalDays: number;
  /** Where today falls: before the first deadline, among them, or past the last. */
  state: 'upcoming' | 'active' | 'finished';
  /** How many days are due by today (0 before the start). */
  dayNumber: number;
  /** Days whose deadline has passed and are not fully ticked off. */
  behind: number;
  /** Calendar days in a row with everything due that day done, ending today or yesterday; days with nothing due don't break it. */
  streak: number;
  /** Days from today to the last deadline (negative once past). */
  daysLeft: number;
  /** Every day is planned and every task is done. */
  complete: boolean;
}

const doneByN = (r: Roadmap): Map<number, boolean> => new Map(allDays(r).map((d) => [d.n, dayDone(d)]));

export function roadmapProgress(r: Roadmap, today: string): Progress {
  const days = allDays(r), done = doneByN(r);
  const tasks = days.reduce((n, d) => n + d.tasks.length, 0), tasksDone = days.reduce((n, d) => n + d.tasks.filter((t) => t.done).length, 0);
  const first = dayDate(r, 1), last = endDate(r);
  const state = today < first ? 'upcoming' : today > last ? 'finished' : 'active';
  let dayNumber = 0, behind = 0;
  const byDate = new Map<string, boolean>(); // a date is clean while everything due on it is done
  for (let n = 1; n <= r.totalDays; n++) {
    const due = dayDate(r, n), ok = done.get(n) === true;
    if (due <= today) dayNumber++;
    if (due < today && !ok && done.has(n)) behind++;
    if (due <= today) byDate.set(due, (byDate.get(due) ?? true) && ok);
  }
  let streak = 0;
  for (let k = 0, d = today; d >= first && k < 400; k++, d = plusDays(d, -1)) {
    const clean = byDate.get(d);
    if (clean === undefined) continue; // nothing due: a rest day
    if (clean) streak++;
    else if (d === today) continue; // today may still be in progress
    else break;
  }
  const daysDone = days.filter(dayDone).length;
  return { tasks, done: tasksDone, ratio: tasks ? tasksDone / tasks : 0, daysDone, totalDays: r.totalDays, state, dayNumber, behind, streak, daysLeft: daysBetween(today, last), complete: days.length === r.totalDays && tasks > 0 && tasksDone === tasks };
}

export interface AgendaItem { phase: RoadmapPhase; day: RoadmapDay | null; n: number; due: string }
export interface Agenda {
  /** Past their deadline and not done, oldest first. */
  overdue: AgendaItem[];
  /** Due today. */
  today: AgendaItem[];
  /** With nothing due today, the next deadline coming. */
  next: AgendaItem | null;
}

/** What to work on now: overdue days, the days due today, and failing those the next one coming. Days still being planned come with day null. */
export function agenda(r: Roadmap, today: string): Agenda {
  const item = (n: number): AgendaItem | null => {
    const phase = r.phases.find((p) => n >= p.startDay && n <= p.endDay);
    return phase ? { phase, day: phase.days.find((d) => d.n === n) ?? null, n, due: dayDate(r, n) } : null;
  };
  const out: Agenda = { overdue: [], today: [], next: null };
  for (let n = 1; n <= r.totalDays; n++) {
    const it = item(n);
    if (!it) continue;
    const ok = it.day ? dayDone(it.day) : false;
    if (it.due < today) { if (!ok) out.overdue.push(it); }
    else if (it.due === today) out.today.push(it);
    else if (!out.today.length && !out.next && !ok) out.next = it;
  }
  return out;
}

/** The first day not yet done, or null when every day is. */
const firstUndone = (r: Roadmap): number | null => {
  const done = doneByN(r);
  for (let n = 1; n <= r.totalDays; n++) if (done.get(n) !== true) return n;
  return null;
};

/** Moves a day's deadline; every later day moves by as much, so the daily rhythm stays. A day can't be due before the one ahead of it. */
export function setDayDue(r: Roadmap, n: number, date: string): Roadmap {
  if (!isKey(date) || n < 1 || n > r.totalDays) return r;
  const floor = n > 1 ? dayDate(r, n - 1) : date, to = date < floor ? floor : date, delta = daysBetween(dayDate(r, n), to);
  if (!delta) return r;
  return { ...r, schedule: r.schedule.map((d, k) => (k >= n - 1 ? plusDays(d, delta) : d)) };
}

/** Catches up: the first day not done is due today, and the rest follow at the same rhythm. */
export function catchUp(r: Roadmap, today: string): Roadmap {
  const n = firstUndone(r);
  return n !== null && dayDate(r, n) < today ? setDayDue(r, n, today) : r;
}

/** Fits the days not yet done between today (or their first deadline, if later) and a final deadline, as evenly as whole days allow. */
export function fitToDeadline(r: Roadmap, end: string, today: string): Roadmap {
  const done = doneByN(r), open: number[] = [];
  for (let n = 1; n <= r.totalDays; n++) if (done.get(n) !== true) open.push(n);
  if (!isKey(end) || !open.length) return r;
  const from = dayDate(r, open[0]) > today ? dayDate(r, open[0]) : today, to = end < from ? from : end, span = daysBetween(from, to);
  const schedule = [...r.schedule];
  open.forEach((n, k) => { schedule[n - 1] = plusDays(from, open.length > 1 ? Math.round((k * span) / (open.length - 1)) : 0); });
  return { ...r, schedule };
}

export function toggleTask(r: Roadmap, taskId: string, done?: boolean): Roadmap {
  return { ...r, phases: r.phases.map((p) => ({ ...p, days: p.days.map((d) => (d.tasks.some((t) => t.id === taskId) ? { ...d, tasks: d.tasks.map((t) => (t.id === taskId ? { ...t, done: done ?? !t.done } : t)) } : d)) })) };
}

/** Ticks or clears every task of one day. */
export function setDayDone(r: Roadmap, n: number, done: boolean): Roadmap {
  return { ...r, phases: r.phases.map((p) => ({ ...p, days: p.days.map((d) => (d.n === n ? { ...d, tasks: d.tasks.map((t) => ({ ...t, done })) } : d)) })) };
}

const mapDays = (r: Roadmap, fn: (d: RoadmapDay) => RoadmapDay): Roadmap => ({ ...r, phases: r.phases.map((p) => ({ ...p, days: p.days.map(fn) })) });

/** Renames a roadmap; a blank name is ignored. */
export function renameRoadmap(r: Roadmap, title: string): Roadmap {
  const t = clean(title, 100);
  return t ? { ...r, title: t } : r;
}

/** Rewrites one task's text and/or minutes; blank text is ignored. */
export function editTask(r: Roadmap, taskId: string, patch: { text?: string; minutes?: number }): Roadmap {
  const text = patch.text === undefined ? undefined : clean(patch.text, 200);
  if (text === '') return r;
  return mapDays(r, (d) => (d.tasks.some((k) => k.id === taskId) ? { ...d, tasks: d.tasks.map((k) => (k.id === taskId ? { ...k, text: text ?? k.text, minutes: patch.minutes === undefined ? k.minutes : Math.min(240, Math.max(5, Math.round(patch.minutes) || k.minutes)) } : k)) } : d));
}

/** Adds a task to the end of a day; blank text is ignored. */
export function addTask(r: Roadmap, n: number, text: string, minutes = 30): Roadmap {
  const t = clean(text, 200);
  if (!t) return r;
  return mapDays(r, (d) => {
    if (d.n !== n) return d;
    const base = d.tasks[0]?.id.replace(/-t\d+$/, '') ?? `d${n}`;
    let i = d.tasks.length + 1;
    while (d.tasks.some((k) => k.id === `${base}-t${i}`)) i++;
    return { ...d, tasks: [...d.tasks, { id: `${base}-t${i}`, text: t, minutes: Math.min(240, Math.max(5, Math.round(minutes) || 30)), done: false }] };
  });
}

/** Removes a task. A day always keeps at least one, so the last one stays. */
export function removeTask(r: Roadmap, taskId: string): Roadmap {
  return mapDays(r, (d) => (d.tasks.length > 1 && d.tasks.some((k) => k.id === taskId) ? { ...d, tasks: d.tasks.filter((k) => k.id !== taskId) } : d));
}

// ---- Storage -------------------------------------------------------------------------------------------------------

export const ROADMAPS_STORAGE_KEY = 'yoji.roadmaps';

function readTask(v: unknown): RoadmapTask | null {
  const t = rec(v);
  return t && typeof t.id === 'string' && clean(t.text, 200) ? { id: t.id, text: clean(t.text, 200), minutes: Math.min(240, Math.max(5, Math.round(Number(t.minutes)) || 30)), done: t.done === true } : null;
}
function readPhase(v: unknown): RoadmapPhase | null {
  const p = rec(v);
  if (!p || typeof p.id !== 'string' || !clean(p.title, 100) || !Number.isInteger(p.startDay) || !Number.isInteger(p.endDay) || (p.endDay as number) < (p.startDay as number)) return null;
  const days = (Array.isArray(p.days) ? p.days : []).flatMap((x): RoadmapDay[] => {
    const d = rec(x);
    const tasks = (Array.isArray(d?.tasks) ? d.tasks : []).map(readTask).filter((t): t is RoadmapTask => !!t);
    return d && Number.isInteger(d.n) && tasks.length ? [{ n: d.n as number, focus: clean(d.focus, 140), tasks }] : [];
  });
  return { id: p.id, title: clean(p.title, 100), summary: clean(p.summary, 300), startDay: p.startDay as number, endDay: p.endDay as number, days };
}

/** The saved deadlines when they are a full, ordered list of dates; otherwise one a day from the start. */
function readSchedule(v: unknown, start: string, total: number): string[] {
  const ok = Array.isArray(v) && v.length === total && v.every((d, k) => isKey(d) && (k === 0 || d >= (v[k - 1] as string)));
  return ok ? (v as string[]) : Array.from({ length: total }, (_, k) => plusDays(start, k));
}

/** The saved roadmaps, anything damaged left out. */
export function restoreRoadmaps(raw: string | null): Roadmap[] {
  try {
    const v = rec(JSON.parse(raw ?? 'null'));
    if (!v || v.version !== 1 || !Array.isArray(v.roadmaps)) return [];
    return v.roadmaps.flatMap((x): Roadmap[] => {
      const r = rec(x);
      const phases = (Array.isArray(r?.phases) ? r.phases : []).map(readPhase).filter((p): p is RoadmapPhase => !!p);
      if (!r || typeof r.id !== 'string' || !clean(r.topic, 120) || !isKey(r.startDate) || !Number.isInteger(r.totalDays) || (r.totalDays as number) < 1 || (r.totalDays as number) > MAX_DAYS || !phases.length) return [];
      return [{
        id: r.id,
        title: clean(r.title, 100) || clean(r.topic, 120),
        topic: clean(r.topic, 120),
        goal: clean(r.goal, 400),
        level: LEVELS.includes(r.level as Level) ? (r.level as Level) : 'beginner',
        minutesPerDay: nearest(MINUTE_OPTIONS, Number(r.minutesPerDay) || 60),
        tasksPerDay: nearest(TASK_OPTIONS, Number(r.tasksPerDay) || 2),
        totalDays: r.totalDays as number,
        startDate: r.startDate,
        schedule: readSchedule(r.schedule, r.startDate, r.totalDays as number),
        summary: clean(r.summary, 500),
        createdAt: Number(r.createdAt) || 0,
        phases,
      }];
    }).slice(0, MAX_ROADMAPS);
  } catch {
    return [];
  }
}

export const serializeRoadmaps = (roadmaps: Roadmap[]): string => JSON.stringify({ version: 1, roadmaps: roadmaps.slice(0, MAX_ROADMAPS) });
