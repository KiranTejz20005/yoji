// The Roadmaps page: say what you want to master and your local Claude writes the plan, phase by phase and day by day.
// Every day has a deadline you can move, so the page can tell you what is due today across all your roadmaps and what is
// overdue. Tasks tick off, and each roadmap shows how far along it is: percent done, days left, streak, days behind.
// The rules and the prompts are in src/shared/roadmap.ts, storage and the work of writing plans in roadmapStore.ts.
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { useT } from '../../shared/i18n/react';
import {
  addTask, agenda, catchUp, dayDate, dayDone, endDate, fitToDeadline, editTask, LEVELS, MINUTE_OPTIONS, phaseProgress, removeTask, renameRoadmap, roadmapProgress, setDayDone, setDayDue, TASK_OPTIONS,
  toggleTask, WEEK_OPTIONS, type AgendaItem, type Level, type Roadmap, type RoadmapDay, type RoadmapPhase,
} from '../../shared/roadmap';
import { fromKey, plusDays, todayKey, weekdayMonthDay } from '../../shared/time';
import { I } from './icons';
import { clearBuildError, planAll, planPhase, openRoadmap, removeRoadmap, startRoadmap, updateRoadmap, useBuilding, useOpenRoadmap, useRoadmaps, useWork } from './roadmapStore';
import './RoadmapView.css';

const pct = (ratio: number): number => Math.round(ratio * 100);
const dateText = (key: string): string => weekdayMonthDay(fromKey(key));

/** What a tick or a date change does to one roadmap. */
interface Edits {
  toggle: (taskId: string, on: boolean) => void; day: (n: number, on: boolean) => void; due: (n: number, date: string) => void;
  text: (taskId: string, text: string) => void; add: (n: number, text: string) => void; remove: (taskId: string) => void;
}
const editsOf = (id: string): Edits => ({
  toggle: (taskId, on) => updateRoadmap(id, (x) => toggleTask(x, taskId, on)),
  day: (n, on) => updateRoadmap(id, (x) => setDayDone(x, n, on)),
  due: (n, date) => updateRoadmap(id, (x) => setDayDue(x, n, date)),
  text: (taskId, text) => updateRoadmap(id, (x) => editTask(x, taskId, { text })),
  add: (n, text) => updateRoadmap(id, (x) => addTask(x, n, text)),
  remove: (taskId) => updateRoadmap(id, (x) => removeTask(x, taskId)),
});

/** The tick beside a task or a day. */
function Check({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }): ReactElement {
  return (
    <span className="rm-check">
      <input type="checkbox" checked={on} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      <span className="rm-box">{I.check}</span>
    </span>
  );
}

/** A line of text edited in place: saved on Enter or when you leave it; Escape or an empty line puts the old text back. */
function EditText({ value, label, className, onSave }: { value: string; label: string; className?: string; onSave: (v: string) => void }): ReactElement {
  const [draft, setDraft] = useState<string | null>(null);
  const done = (save: boolean): void => { if (save && draft !== null && draft.trim() && draft.trim() !== value) onSave(draft); setDraft(null); };
  return (
    <input
      className={`rm-edit ${className ?? ''}`} value={draft ?? value} aria-label={label} maxLength={200}
      onChange={(e) => setDraft(e.target.value)} onBlur={() => done(true)}
      onKeyDown={(e) => { if (e.key === 'Enter') { done(true); e.currentTarget.blur(); } else if (e.key === 'Escape') { done(false); e.currentTarget.blur(); } }}
    />
  );
}

function Ring({ ratio, size = 76 }: { ratio: number; size?: number }): ReactElement {
  const r = size / 2 - 5, c = 2 * Math.PI * r;
  return (
    <svg className="rm-ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" className="rm-ring-track" strokeWidth="5" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" className={`rm-ring-arc ${ratio >= 1 ? 'full' : ''}`} strokeWidth="5" strokeLinecap="round" strokeDasharray={`${(c * Math.min(1, ratio)).toFixed(1)} ${c.toFixed(1)}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
    </svg>
  );
}

/** The form that starts a roadmap. */
function NewRoadmap({ onDone, onCancel }: { onDone: (id: string) => void; onCancel: () => void }): ReactElement {
  const t = useT(), build = useBuilding();
  const [topic, setTopic] = useState(''), [goal, setGoal] = useState(''), [level, setLevel] = useState<Level>('beginner'), [weeks, setWeeks] = useState<number>(4), [minutes, setMinutes] = useState<number>(60), [tasks, setTasks] = useState<number>(2), [start, setStart] = useState(todayKey());
  const submit = async (): Promise<void> => {
    if (!topic.trim() || build.busy) return;
    const id = await startRoadmap({ topic, goal, level, weeks, minutesPerDay: minutes, tasksPerDay: tasks, startDate: start });
    if (id) onDone(id);
  };
  const chips = <T extends number | string>(value: T, options: readonly T[], set: (v: T) => void, text: (v: T) => string): ReactElement => (
    <span className="rm-chips">{options.map((o) => <button key={o} type="button" className={value === o ? 'on' : ''} aria-pressed={value === o} disabled={build.busy} onClick={() => set(o)}>{text(o)}</button>)}</span>
  );
  return (
    <form className="rm-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label className="rm-field">
        <span>{t('roadmap.topic')}</span>
        <input autoFocus value={topic} maxLength={120} disabled={build.busy} placeholder={t('roadmap.topicPlaceholder')} onChange={(e) => { setTopic(e.target.value); clearBuildError(); }} />
      </label>
      <label className="rm-field">
        <span>{t('roadmap.goal')}</span>
        <textarea value={goal} rows={2} maxLength={400} disabled={build.busy} placeholder={t('roadmap.goalPlaceholder')} onChange={(e) => setGoal(e.target.value)} />
      </label>
      <div className="rm-field"><span>{t('roadmap.level')}</span>{chips<Level>(level, LEVELS, setLevel, (l) => t(`roadmap.level.${l}`))}</div>
      <div className="rm-field"><span>{t('roadmap.length')}</span>{chips<number>(weeks, WEEK_OPTIONS, setWeeks, (w) => t('roadmap.weeks', { count: w }))}</div>
      <div className="rm-field"><span>{t('roadmap.daily')}</span>{chips<number>(minutes, MINUTE_OPTIONS, setMinutes, (m) => t('roadmap.minutes', { count: m }))}</div>
      <div className="rm-field"><span>{t('roadmap.tasksPerDay')}</span>{chips<number>(tasks, TASK_OPTIONS, setTasks, (n) => t('roadmap.tasks', { count: n }))}</div>
      <label className="rm-field">
        <span>{t('roadmap.start')}</span>
        <span className="rm-row">
          <input type="date" className="rm-date" value={start} disabled={build.busy} onChange={(e) => e.target.value && setStart(e.target.value)} />
          <small className="rm-muted">{t('roadmap.finishes', { date: dateText(plusDays(start, weeks * 7 - 1)) })}</small>
        </span>
      </label>
      {build.error ? <p className="rm-error" role="alert">{t('roadmap.buildFailed', { error: build.error })}</p> : null}
      {build.busy ? <p className="rm-busy" role="status"><span className="rm-spin" aria-hidden="true" />{t('roadmap.building')}<small>{t('roadmap.buildingHint')}</small></p> : null}
      <div className="rm-actions">
        <button type="button" className="btn" onClick={onCancel}>{t('roadmap.cancel')}</button>
        <button type="submit" className="btn pri" disabled={!topic.trim() || build.busy}>{t('roadmap.build')}</button>
      </div>
    </form>
  );
}

function statusOf(t: ReturnType<typeof useT>, r: Roadmap, p: ReturnType<typeof roadmapProgress>): string {
  return p.complete ? t('roadmap.state.complete') : p.state === 'upcoming' ? t('roadmap.state.upcoming', { date: dateText(dayDate(r, 1)) }) : p.state === 'finished' ? t('roadmap.state.finished') : t('roadmap.stat.day', { day: p.dayNumber, total: r.totalDays });
}

function Card({ r, onOpen }: { r: Roadmap; onOpen: () => void }): ReactElement {
  const t = useT(), p = roadmapProgress(r, todayKey());
  return (
    <button className="rm-card" onClick={onOpen}>
      <span className="rm-card-top"><b>{r.title}</b><span className="rm-card-pct">{pct(p.ratio)}%</span></span>
      <span className="rm-card-sub">{r.topic}</span>
      <span className="rm-bar" role="progressbar" aria-valuenow={pct(p.ratio)} aria-valuemin={0} aria-valuemax={100} aria-label={t('roadmap.progress', { percent: pct(p.ratio) })}><i style={{ width: `${pct(p.ratio)}%` }} /></span>
      <span className="rm-card-foot">
        <span>{statusOf(t, r, p)}</span>
        {p.behind ? <span className="rm-late">{t('roadmap.stat.behind', { count: p.behind })}</span> : p.streak ? <span className="rm-ok">{t('roadmap.stat.streak', { count: p.streak })}</span> : null}
      </span>
      <span className="rm-card-foot"><span>{t('roadmap.deadline')}: {dateText(endDate(r))}</span>{p.state !== 'finished' ? <span>{t('roadmap.daysLeft', { count: Math.max(0, p.daysLeft) })}</span> : null}</span>
    </button>
  );
}

function TaskRow({ id, text, minutes, done, edits, canRemove }: { id: string; text: string; minutes: number; done: boolean; edits: Edits; canRemove: boolean }): ReactElement {
  const t = useT();
  return (
    <li className={`rm-task ${done ? 'done' : ''}`}>
      <Check on={done} label={text} onChange={(on) => edits.toggle(id, on)} />
      <EditText className="rm-task-t" value={text} label={t('roadmap.editTask')} onSave={(v) => edits.text(id, v)} />
      <span className="rm-task-m">{t('roadmap.minutes', { count: minutes })}</span>
      {canRemove ? <button type="button" className="rm-x" aria-label={t('roadmap.removeTask')} title={t('roadmap.removeTask')} onClick={() => edits.remove(id)}>×</button> : null}
    </li>
  );
}

/** The line under a day's tasks for adding one more. */
function AddTask({ n, onAdd }: { n: number; onAdd: Edits['add'] }): ReactElement {
  const t = useT(), [text, setText] = useState('');
  const submit = (): void => { if (text.trim()) { onAdd(n, text); setText(''); } };
  return <input className="rm-add" value={text} maxLength={200} placeholder={t('roadmap.addTaskPlaceholder')} aria-label={t('roadmap.addTask')} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} onBlur={submit} />;
}

/** One day: its deadline (editable), its focus and its tasks. */
function DayBlock({ r, day, now, edits }: { r: Roadmap; day: RoadmapDay; now: string; edits: Edits }): ReactElement {
  const t = useT(), done = dayDone(day), due = dayDate(r, day.n), late = due < now && !done;
  return (
    <section className={`rm-day ${due === now ? 'today' : ''} ${done ? 'done' : ''} ${late ? 'late' : ''}`} aria-current={due === now ? 'date' : undefined}>
      <header>
        <Check on={done} label={t('roadmap.markDay', { n: day.n })} onChange={(on) => edits.day(day.n, on)} />
        <b>{t('roadmap.day', { n: day.n })}</b>
        {late ? <span className="rm-badge">{t('roadmap.overdue')}</span> : null}
        <label className="rm-due" title={t('roadmap.dueHint')}>
          <span>{t('roadmap.due')}</span>
          <input type="date" value={due} aria-label={`${t('roadmap.due')}: ${t('roadmap.day', { n: day.n })}`} onChange={(e) => e.target.value && edits.due(day.n, e.target.value)} />
        </label>
        {day.focus ? <span className="rm-day-focus">{day.focus}</span> : null}
      </header>
      <ul>{day.tasks.map((k) => <TaskRow key={k.id} id={k.id} text={k.text} minutes={k.minutes} done={k.done} edits={edits} canRemove={day.tasks.length > 1} />)}</ul>
      <AddTask n={day.n} onAdd={edits.add} />
    </section>
  );
}

/** A day on the agenda: its block, or a note while Claude hasn't written it yet. */
function AgendaDay({ r, item, now, edits }: { r: Roadmap; item: AgendaItem; now: string; edits: Edits }): ReactElement {
  const t = useT();
  return item.day ? <DayBlock r={r} day={item.day} now={now} edits={edits} /> : <p className="rm-muted">{t('roadmap.day', { n: item.n })} · {dateText(item.due)}: {t('roadmap.todayUnplanned')}</p>;
}

/** What one roadmap wants from you now: overdue days, today's, or the next one coming. */
function RoadmapAgenda({ r, now, title }: { r: Roadmap; now: string; title?: boolean }): ReactElement | null {
  const t = useT(), a = useMemo(() => agenda(r, now), [r, now]), edits = editsOf(r.id);
  if (!a.overdue.length && !a.today.length && !a.next) return null;
  return (
    <div className="rm-ag">
      {title ? <h3>{r.title}</h3> : null}
      {a.overdue.length && title ? (
        <details className="rm-over">
          <summary>
            <span className="rm-late">{t('roadmap.stat.behind', { count: a.overdue.length })}</span>
            <button className="btn" onClick={(e) => { e.preventDefault(); updateRoadmap(r.id, (x) => catchUp(x, now)); }}>{t('roadmap.catchUp')}</button>
          </summary>
          {a.overdue.map((it) => <AgendaDay key={it.n} r={r} item={it} now={now} edits={edits} />)}
        </details>
      ) : a.overdue.map((it) => <AgendaDay key={it.n} r={r} item={it} now={now} edits={edits} />)}
      {a.today.map((it) => <AgendaDay key={it.n} r={r} item={it} now={now} edits={edits} />)}
      {a.next ? <><p className="rm-next">{t('roadmap.next')} · {dateText(a.next.due)}</p><AgendaDay r={r} item={a.next} now={now} edits={edits} /></> : null}
    </div>
  );
}

/** Today across every roadmap: the one list to work through each day. */
function Today({ roadmaps, now }: { roadmaps: Roadmap[]; now: string }): ReactElement | null {
  const t = useT();
  const live = roadmaps.filter((r) => { const a = agenda(r, now); return a.overdue.length || a.today.length || a.next; });
  const due = roadmaps.flatMap((r) => agenda(r, now).today.flatMap((i) => i.day?.tasks ?? []));
  if (!roadmaps.length) return null;
  return (
    <section className="rm-todaybox">
      <h2>{t('roadmap.agenda')}<small>{due.length ? t('roadmap.agendaDone', { done: due.filter((k) => k.done).length, total: due.length }) : t('roadmap.agendaClear')}</small></h2>
      {live.map((r) => <RoadmapAgenda key={r.id} r={r} now={now} title />)}
    </section>
  );
}

function Phase({ r, phase, now, open, onOpen, edits }: { r: Roadmap; phase: RoadmapPhase; now: string; open: boolean; onOpen: () => void; edits: Edits }): ReactElement {
  const t = useT(), w = useWork(r.id), p = phaseProgress(phase);
  const writing = w.writing === phase.id, failed = w.failed?.phase === phase.id ? w.failed.error : null;
  return (
    <div className={`rm-phase ${open ? 'open' : ''}`}>
      <button className="rm-phase-head" aria-expanded={open} onClick={onOpen}>
        <span className="rm-chev" aria-hidden="true">{I.chev}</span>
        <span className="rm-phase-t"><b>{phase.title}</b><small>{t('roadmap.phase.days', { start: phase.startDay, end: phase.endDay })} · {t('roadmap.phase.due', { date: dateText(dayDate(r, phase.endDay)) })}</small></span>
        <span className="rm-phase-n">{p.planned ? `${pct(p.ratio)}%` : writing ? t('roadmap.phase.planning') : t('roadmap.phase.unplanned')}</span>
        <span className="rm-bar sm"><i style={{ width: `${pct(p.ratio)}%` }} /></span>
      </button>
      {open ? (
        <div className="rm-phase-body">
          {phase.summary ? <p className="rm-phase-sum">{phase.summary}</p> : null}
          {p.planned ? phase.days.map((d) => <DayBlock key={d.n} r={r} day={d} now={now} edits={edits} />) : (
            <div className="rm-unplanned">
              {writing ? <p role="status"><span className="rm-spin" aria-hidden="true" />{t('roadmap.phase.planning')}</p> : (
                <>
                  {failed ? <p className="rm-error" role="alert">{t('roadmap.phase.failed', { error: failed })}</p> : null}
                  <button className="btn" disabled={!!w.writing} onClick={() => void planPhase(r.id, phase.id)}>{t('roadmap.phase.plan')}</button>
                </>
              )}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function Detail({ id, onBack }: { id: string; onBack: () => void }): ReactElement | null {
  const t = useT(), r = useRoadmaps().find((x) => x.id === id), w = useWork(id), [sure, setSure] = useState(false), [opened, setOpened] = useState<Record<string, boolean>>({});
  const now = todayKey();
  const p = useMemo(() => (r ? roadmapProgress(r, now) : null), [r, now]);
  const a = useMemo(() => (r ? agenda(r, now) : null), [r, now]);
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) onBack(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onBack]);
  if (!r || !p || !a) return null;
  const edits = editsOf(id), here = (a.overdue[0] ?? a.today[0] ?? a.next)?.phase.id;
  const isOpen = (ph: RoadmapPhase): boolean => opened[ph.id] ?? ph.id === here;
  const unplanned = r.phases.filter((ph) => !ph.days.length).length;
  return (
    <>
      <header className="rm-head">
        <button className="btn" onClick={onBack}>{I.left}<span>{t('roadmap.back')}</span></button>
        <span className="rm-crumb">{t('roadmap.place')} / <b>{r.title}</b></span>
        <span className="sp" />
        <button className={`btn ${sure ? 'danger' : ''}`} onClick={() => { if (sure) { removeRoadmap(id); onBack(); } else setSure(true); }} onBlur={() => setSure(false)}>{sure ? t('roadmap.deleteConfirm') : t('roadmap.delete')}</button>
      </header>
      <div className="rm-scroll">
        <div className="rm-hero">
          <div className="rm-ringwrap"><Ring ratio={p.ratio} /><b>{pct(p.ratio)}%</b></div>
          <div className="rm-hero-t">
            <h1><EditText value={r.title} label={t('roadmap.renameTitle')} onSave={(v) => updateRoadmap(id, (x) => renameRoadmap(x, v))} /></h1>
            <p>{r.summary || r.topic}</p>
            <div className="rm-stats">
              <span>{statusOf(t, r, p)}</span>
              <span>{t('roadmap.stat.tasks', { done: p.done, total: p.tasks })}</span>
              <span>{t('roadmap.meta', { level: t(`roadmap.level.${r.level}`), minutes: t('roadmap.minutes', { count: r.minutesPerDay }) })} · {t('roadmap.tasks', { count: r.tasksPerDay })}</span>
              {p.streak ? <span className="rm-ok">{t('roadmap.stat.streak', { count: p.streak })}</span> : null}
              {p.behind ? <span className="rm-late">{t('roadmap.stat.behind', { count: p.behind })}</span> : p.state === 'active' && p.tasks ? <span className="rm-ok">{t('roadmap.stat.onTrack')}</span> : null}
            </div>
            <div className="rm-deadline">
              <label title={t('roadmap.deadlineHint')}>
                <span>{t('roadmap.deadline')}</span>
                <input type="date" value={endDate(r)} aria-label={t('roadmap.deadline')} onChange={(e) => e.target.value && updateRoadmap(id, (x) => fitToDeadline(x, e.target.value, now))} />
              </label>
              {p.state !== 'finished' ? <span className="rm-muted">{t('roadmap.daysLeft', { count: Math.max(0, p.daysLeft) })}</span> : null}
              {p.behind ? <button className="btn" onClick={() => updateRoadmap(id, (x) => catchUp(x, now))}>{t('roadmap.catchUp')}</button> : null}
            </div>
          </div>
        </div>
        <div className="rm-line" aria-hidden="true">
          {r.phases.map((ph) => <span key={ph.id} style={{ flex: ph.endDay - ph.startDay + 1 }} title={ph.title}><i style={{ width: `${pct(phaseProgress(ph).ratio)}%` }} /></span>)}
          {p.state === 'active' ? <em style={{ left: `${((p.dayNumber - 0.5) / r.totalDays) * 100}%` }} /> : null}
        </div>

        <section className="rm-today">
          <h2>{t('roadmap.today')}</h2>
          <RoadmapAgenda r={r} now={now} />
          {!a.overdue.length && !a.today.length && !a.next ? <p className="rm-muted">{t('roadmap.todayEmpty')}</p> : null}
        </section>

        <h2 className="rm-sect">{t('roadmap.phases')}{unplanned && !w.writing ? <button className="btn" onClick={() => void planAll(id)}>{t('roadmap.phase.planAll')}</button> : null}</h2>
        {r.phases.map((ph) => <Phase key={ph.id} r={r} phase={ph} now={now} open={isOpen(ph)} onOpen={() => setOpened((o) => ({ ...o, [ph.id]: !isOpen(ph) }))} edits={edits} />)}
      </div>
    </>
  );
}

export function RoadmapView(): ReactElement {
  const t = useT(), roadmaps = useRoadmaps(), build = useBuilding();
  const openId = useOpenRoadmap(), setOpenId = openRoadmap, [creating, setCreating] = useState(false);
  const shown = openId && roadmaps.some((r) => r.id === openId) ? openId : null;
  const now = todayKey();
  return (
    <section className="view rm">
      {shown ? <Detail key={shown} id={shown} onBack={() => setOpenId(null)} /> : (
        <>
          <header className="rm-top">
            <div><h1>{t('roadmap.place')}</h1><p>{t('roadmap.subtitle')}</p></div>
            {creating ? null : <button className="btn pri" onClick={() => setCreating(true)}>{I.plus}<span>{t('roadmap.new')}</span></button>}
          </header>
          <div className="rm-scroll">
            {creating || build.busy ? <NewRoadmap onDone={(id) => { setCreating(false); setOpenId(id); }} onCancel={() => setCreating(false)} /> : null}
            <Today roadmaps={roadmaps} now={now} />
            {roadmaps.length ? (
              <div className="rm-grid">{roadmaps.map((r) => <Card key={r.id} r={r} onOpen={() => setOpenId(r.id)} />)}</div>
            ) : creating || build.busy ? null : (
              <div className="rm-empty"><b>{t('roadmap.empty')}</b><p>{t('roadmap.emptyHint')}</p><button className="btn pri" onClick={() => setCreating(true)}>{I.plus}<span>{t('roadmap.new')}</span></button></div>
            )}
            <p className="rm-foot">{t('roadmap.saved')}</p>
          </div>
        </>
      )}
    </section>
  );
}
