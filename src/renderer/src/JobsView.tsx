// The Jobs page: paste a hiring post and it keeps the recruiter's address, the link and the description; then you mark
// whether you applied and how it went. Stored in the backend (convex/jobs.ts), rules in src/shared/jobs.ts.
import { useState, type ReactElement } from 'react';
import { useT } from '../../shared/i18n/react';
import { jobAdd, jobRemove, jobUpdate, useJobs, type AgentConn, type Job } from '../../shared/agentClient';
import { daysSince, followUpDue, JOB_LINE_MAX, JOB_STATUSES, JOB_TEXT_MAX, JOB_URL_MAX, mailtoFor, readPost, type JobStatus, type PostDetails } from '../../shared/jobs';
import { weekdayMonthDay } from '../../shared/time';
import { errorText, useAgentConn } from './data';
import { I } from './icons';
import { openExternal } from './integrationsData';
import { toast } from './store';
import './JobsView.css';

const fail = (e: unknown): void => void toast(errorText(e), false, 'error');

const FILTERS = ['all', 'todo', 'applied', 'followUp', 'closed'] as const;
type Filter = (typeof FILTERS)[number];
const matches = (job: Job, filter: Filter, now: number): boolean =>
  filter === 'all' ? true
  : filter === 'todo' ? job.status === 'todo'
  : filter === 'applied' ? job.status === 'applied' || job.status === 'interview'
  : filter === 'followUp' ? followUpDue(job, now)
  : job.status === 'offer' || job.status === 'rejected';

const FIELDS = ['role', 'company', 'email', 'url'] as const;

/** Paste the post; what it says fills the fields until you type over them. */
function AddJob({ conn, jobs }: { conn: AgentConn | null; jobs: Job[] }): ReactElement {
  const t = useT();
  const [post, setPost] = useState(''), [typed, setTyped] = useState<Partial<PostDetails>>({}), [busy, setBusy] = useState(false);
  const values: PostDetails = { ...readPost(post), ...typed };
  const duplicate = jobs.some((j) => (!!values.email && j.email.toLowerCase() === values.email.toLowerCase()) || (!!values.url && j.url === values.url));
  const empty = !post.trim() && FIELDS.every((f) => !values[f].trim());
  const save = (): void => {
    if (!conn || empty || busy) return;
    setBusy(true);
    jobAdd(conn, { ...values, description: post })
      .then(() => { setPost(''); setTyped({}); }, fail)
      .finally(() => setBusy(false));
  };
  return (
    <form className="jb-add" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <textarea
        className="jb-input" rows={3} value={post} maxLength={JOB_TEXT_MAX} aria-label={t('jobs.paste')} placeholder={t('jobs.paste')}
        onChange={(e) => setPost(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } }}
      />
      <div className="jb-fields">
        {FIELDS.map((f) => (
          <label key={f}>
            <span>{t(`jobs.field.${f}`)}</span>
            <input className="jb-input" value={values[f]} maxLength={f === 'url' ? JOB_URL_MAX : JOB_LINE_MAX} onChange={(e) => setTyped({ ...typed, [f]: e.target.value })} />
          </label>
        ))}
      </div>
      <div className="jb-actions">
        {duplicate ? <span className="jb-warn" role="status">{t('jobs.duplicate')}</span> : null}
        <button type="submit" className="btn pri" disabled={!conn || empty || busy}>{t('jobs.save')}</button>
      </div>
    </form>
  );
}

function JobRow({ conn, job, now }: { conn: AgentConn; job: Job; now: number }): ReactElement {
  const t = useT();
  const [open, setOpen] = useState(false), [confirm, setConfirm] = useState(false), [notes, setNotes] = useState<string | null>(null);
  const applied = job.status !== 'todo';
  const set = (change: Parameters<typeof jobUpdate>[2]): void => void jobUpdate(conn, job._id, change).catch(fail);
  const title = job.role || job.company || job.email || t('jobs.untitled');
  const due = followUpDue(job, now);
  return (
    <li className={`jb-row ${due ? 'due' : ''}`}>
      <div className="jb-top">
        <div className="jb-main">
          <b>{title}</b>
          <span className="jb-sub">
            {job.role && job.company ? <span>{job.company}</span> : null}
            {job.email ? <span>{job.email}</span> : null}
            <span>
              {job.appliedAt !== undefined
                ? t('jobs.appliedOn', { date: weekdayMonthDay(new Date(job.appliedAt)) })
                : t('jobs.savedAgo', { count: daysSince(job.createdAt, now) })}
            </span>
          </span>
        </div>
        <div className="jb-yesno" role="group" aria-label={t('jobs.applied')}>
          <span>{t('jobs.applied')}</span>
          <button type="button" className={applied ? 'on yes' : ''} aria-pressed={applied} onClick={() => applied || set({ status: 'applied' })}>{t('jobs.yes')}</button>
          <button type="button" className={applied ? '' : 'on'} aria-pressed={!applied} onClick={() => applied && set({ status: 'todo' })}>{t('jobs.no')}</button>
        </div>
      </div>
      <div className="jb-bar">
        {applied ? (
          <select className="jb-input" value={job.status} aria-label={t('jobs.stage')} onChange={(e) => set({ status: e.target.value as JobStatus })}>
            {JOB_STATUSES.filter((s) => s !== 'todo').map((s) => <option key={s} value={s}>{t(`jobs.status.${s}`)}</option>)}
          </select>
        ) : null}
        {job.email ? <button type="button" className="btn" onClick={() => window.open(mailtoFor(job.email, job.role), '_blank', 'noopener')}>{t('jobs.email')}</button> : null}
        {job.url ? <button type="button" className="btn" onClick={() => openExternal(job.url)}>{I.external}<span>{t('jobs.openPost')}</span></button> : null}
        <button type="button" className="btn ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{t('jobs.details')}</button>
        {due ? (
          <span className="jb-due">
            <span>{t('jobs.followUpDue')}</span>
            <button type="button" className="btn" onClick={() => set({ followedUp: true })}>{t('jobs.followedUp')}</button>
          </span>
        ) : null}
      </div>
      {open ? (
        <div className="jb-details">
          <textarea
            className="jb-input" rows={2} value={notes ?? job.notes} maxLength={JOB_TEXT_MAX} aria-label={t('jobs.notes')} placeholder={t('jobs.notes')}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => { if (notes !== null && notes !== job.notes) set({ notes }); setNotes(null); }}
          />
          {job.description ? <pre>{job.description}</pre> : null}
          <button type="button" className="btn ghost jb-delete" onBlur={() => setConfirm(false)} onClick={() => (confirm ? void jobRemove(conn, job._id).catch(fail) : setConfirm(true))}>
            {confirm ? t('jobs.deleteConfirm') : t('jobs.delete')}
          </button>
        </div>
      ) : null}
    </li>
  );
}

export function JobsView(): ReactElement {
  const t = useT(), conn = useAgentConn(), jobs = useJobs(conn);
  const [filter, setFilter] = useState<Filter>('all'), [query, setQuery] = useState('');
  const now = Date.now(), all = jobs ?? [];
  const needle = query.trim().toLowerCase();
  const shown = all.filter((j) => matches(j, filter, now) && (!needle || [j.role, j.company, j.email, j.description, j.notes].some((v) => v.toLowerCase().includes(needle))));
  return (
    <section className="view jb">
      <header className="jb-head">
        <h1>{t('jobs.place')}</h1>
        <p>{t('jobs.subtitle')}</p>
      </header>
      <div className="jb-scroll">
        <AddJob conn={conn} jobs={all} />
        {all.length ? (
          <div className="jb-filters">
            {FILTERS.map((f) => (
              <button key={f} type="button" className={filter === f ? 'on' : ''} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {t(`jobs.filter.${f}`)} <small>{all.filter((j) => matches(j, f, now)).length}</small>
              </button>
            ))}
            <input className="jb-input jb-search" type="search" value={query} aria-label={t('jobs.search')} placeholder={t('jobs.search')} onChange={(e) => setQuery(e.target.value)} />
          </div>
        ) : null}
        {conn && shown.length ? (
          <ul className="jb-list">{shown.map((j) => <JobRow key={j._id} conn={conn} job={j} now={now} />)}</ul>
        ) : jobs ? (
          <p className="jb-empty">{all.length ? t('jobs.noMatch') : t('jobs.empty')}</p>
        ) : null}
      </div>
    </section>
  );
}
