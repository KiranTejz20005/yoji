// The sidebar: nav and projects.
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from 'react';
import { fitSidebar, useSideFit } from './sideFit';
import type { Task } from '../../shared/types';
import { createProject, goPage, moveProject, moveToGroup, openAccount, openCmdk, openMenu, openProject, openQuick, projectMenu, renameProject, revealTask } from './actions';
import { overdueItems, TasksNav } from './Overdue';
import type { TasksScope } from '../../shared/tasksModel';
import { tasksScope } from './tasksScope';
import { getModel, useConn, useModel } from './data';
import { DocumentIcon, I, Logo, ProjectIcon } from './icons';
import { ContentIcon, JobsIcon, RoadmapIcon } from './ContentIcon';
import { openIconPicker, ProjectIconPickerHost, usePickerProject } from './ProjectIconPicker';
import { setUI, useUI } from './store';
import { useCaptains } from './integrationsData';
import { ConnectionLine } from './Connection';
import { ProfileFace } from './ProfileFace';
import { useWorkspaceName } from './accounts';
import { openTab } from './Tabs';
import { useAgents, useNow } from './agentsUi';
import { bridge, keyCap, keyText } from './platform';
import { FavoritesNav } from './FavoritesNav';
import { useT } from '../../shared/i18n/react';
import { openRoadmap } from './roadmapStore';
import { StickyIcon, toggleStickyList, useStickyListOpen } from './StickyNotes';

/** True while Shift alone has been held a moment outside a text field, to show the ⇧1–9 project keys. */
function useShiftHint(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let timer = 0;
    const off = () => {
      clearTimeout(timer);
      setOn(false);
    };
    const down = (e: KeyboardEvent) => {
      if (e.key !== 'Shift') return off();
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || (e.target as Element | null)?.closest?.('input,textarea,select,[contenteditable]')) return;
      timer = window.setTimeout(() => setOn(true), 60);
    };
    const up = (e: KeyboardEvent) => e.key === 'Shift' && off();
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', off);
    window.addEventListener('pointerdown', off, true);
    return () => {
      off();
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', off);
      window.removeEventListener('pointerdown', off, true);
    };
  }, []);
  return on;
}

/** The Tasks row with its overdue count: the one row that follows every task change, so a task edit redraws only it. */
function TasksRow({ side, on, scope }: { side: RefObject<HTMLElement | null>; on: boolean; scope: TasksScope }): ReactElement {
  const m = useModel(), overdue = useConn().ready ? overdueItems(m, scope) : [];
  const sent = JSON.stringify(scope);
  useEffect(() => bridge.tasksScope(JSON.parse(sent) as TasksScope), [sent]);
  useLayoutEffect(() => {
    if (side.current) fitSidebar(side.current);
  }, [overdue.length]);
  return (
    <TasksNav
      on={on}
      overdue={overdue}
      onOpen={() => {
        setUI({ tag: null, project: null });
        goPage('tasks');
      }}
      onPick={(id) => revealTask(getModel().task(id))}
    />
  );
}

export function Sidebar(): ReactElement {
  const ui = useUI();
  const agents = useAgents(useNow());
  const captains = useCaptains(ui.page === 'agents').captains;
  const side = useRef<HTMLElement>(null);
  const stickies = useStickyListOpen();
  const workspace = useWorkspaceName(), t = useT();
  useSideFit(side);
  return (
    <aside ref={side} className="side" inert={ui.sideHidden}>
      <div className="side-top">
        <div className="lights">
          <i />
          <i />
          <i />
        </div>
      </div>
      <div className="side-head" data-steps={3}>
        <div className="brand no2">
          <Logo />
          <span className="no1">yoji</span>
        </div>
        <span className="sp" />
        <button className="ib" title={keyText(`${t('shell.search')}  ⌘K`)} onClick={openCmdk}>
          {I.search}
        </button>
        <button className="ib" title={`${t('tasks.newTask')}  N`} onClick={() => openQuick()}>
          {I.compose}
        </button>
      </div>
      <nav className="nav">
        <TasksRow side={side} on={ui.page === 'tasks' && !ui.tag && !ui.project} scope={tasksScope(ui)} />
        <button className={`ni ${ui.page === 'cal' ? 'on' : ''}`} onClick={() => goPage('cal')}>
          <span className="ni-ic">{I.cal}</span><span className="ni-t">{t('tasks.place.calendar')}</span>
        </button>
        <button className={`ni ${ui.page === 'documents' ? 'on' : ''}`} onClick={() => openTab({ kind: 'documents' })}>
          <span className="ni-ic"><DocumentIcon /></span><span className="ni-t">{t('tasks.place.documents')}</span>
        </button>
        <button className={`ni ${ui.page === 'resources' ? 'on' : ''}`} onClick={() => openTab({ kind: 'resources' })}>
          <span className="ni-ic">{I.link}</span><span className="ni-t">{t('links.place')}</span>
        </button>
        <button className={`ni ${ui.page === 'content' ? 'on' : ''}`} onClick={() => openTab({ kind: 'content' })}>
          <span className="ni-ic"><ContentIcon /></span><span className="ni-t">{t('content.place')}</span>
        </button>
        <button className={`ni ${ui.page === 'roadmap' ? 'on' : ''}`} onClick={() => { openRoadmap(null); openTab({ kind: 'roadmap' }); }}>
          <span className="ni-ic"><RoadmapIcon /></span><span className="ni-t">{t('roadmap.place')}</span>
        </button>
        <button className={`ni ${ui.page === 'jobs' ? 'on' : ''}`} onClick={() => openTab({ kind: 'jobs' })}>
          <span className="ni-ic"><JobsIcon /></span><span className="ni-t">{t('jobs.place')}</span>
        </button>
        <button className={`ni ${stickies ? 'on' : ''}`} aria-expanded={stickies} onClick={toggleStickyList}>
          <span className="ni-ic"><StickyIcon /></span><span className="ni-t">{t('sticky.place')}</span>
        </button>
      </nav>
      <div className="side-scroll">
        <FavoritesNav canvas={agents.ready ? agents.chats : null} captains={captains} />
        <ProjectNav />
      </div>
      <div className="side-foot">
        {ui.sideHidden ? null : <ConnectionLine />}
        <button className={`side-me ${ui.layers.at(-1)?.type === 'account' ? 'on' : ''}`} aria-label={t('shell.profileMenu')} aria-haspopup="menu" onClick={(e) => openAccount(e.currentTarget.getBoundingClientRect())}>
          <ProfileFace className="me-av" />
          <span className="me-t">
            <b>{workspace}</b>
          </span>
          <svg className="me-chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M3.5 7.2 6 4.7l2.5 2.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
      <ProjectIconPickerHost />
    </aside>
  );
}

function NameInput({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      ref={ref}
      className="pj-input"
      defaultValue={initial}
      placeholder={t('tasks.project.name')}
      aria-label={t('tasks.project.name')}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(e.currentTarget.value);
        if (e.key === 'Escape') finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}

function ProjectNav() {
  const shiftHint = useShiftHint();
  const ui = useUI(), m = useModel(), t = useT();
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; mode: 'task' | 'above' | 'below' } | null>(null);
  const picking = usePickerProject();
  return (
    <>
      <div className="side-sec with-add">
        {t('tasks.projects')}
        <button className="ib" title={t('tasks.project.new')} aria-label={t('tasks.project.new')} onClick={() => setAdding(true)}>
          {I.plus}
        </button>
      </div>
      <nav className="nav projects">
        {m.projects.map((p, i) => {
          if (renaming === p._id)
            return (
              <div key={p._id} className="ni editing">
                <ProjectIcon c={p.color} icon={p.icon} size={16} />
                <NameInput
                  initial={p.name}
                  onDone={(v) => {
                    setRenaming(null);
                    if (v) renameProject(p._id, v);
                  }}
                />
              </div>
            );
          return (
            <button
              key={p._id}
              draggable
              data-project={p._id}
              className={`ni ${ui.page === 'tasks' && ui.project === p._id ? 'on' : ''} ${drop?.id === p._id ? 'drop-' + drop.mode : ''}`}
              onClick={() => openProject(p._id)}
              onDoubleClick={() => setRenaming(p._id)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openMenu(projectMenu(p._id, () => setRenaming(p._id)));
              }}
              onDragStart={(e) => {
                e.dataTransfer.setData('text/yoji-project', p._id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                const mode = e.dataTransfer.types.includes('text/yoji-task') ? 'task' : e.dataTransfer.types.includes('text/yoji-project') ? (e.clientY > r.top + r.height / 2 ? 'below' : 'above') : null;
                if (!mode) return;
                e.preventDefault();
                if (drop?.id !== p._id || drop.mode !== mode) setDrop({ id: p._id, mode });
              }}
              onDragLeave={() => setDrop(null)}
              onDrop={(e) => {
                e.preventDefault();
                const below = drop?.id === p._id && drop.mode === 'below';
                setDrop(null);
                const pid = e.dataTransfer.getData('text/yoji-project');
                const before = below ? m.projects[i + 1]?._id ?? null : p._id;
                if (pid) return pid !== p._id && pid !== before && moveProject(pid, before);
                const tid = e.dataTransfer.getData('text/yoji-task'), mm = getModel();
                const ids = ui.picked.includes(tid) ? ui.picked : [tid];
                const ts = ids.map((id) => mm.task(id)).filter((t): t is Task => !!t);
                if (ts.length) moveToGroup(ts, { project: p._id }, p.name);
              }}
            >
              <span
                className={`pj-ib ${picking === p._id ? 'on' : ''}`}
                role="button"
                aria-label={t('tasks.changeIcon')}
                onClick={(e) => {
                  e.stopPropagation();
                  openIconPicker(p._id, e.currentTarget);
                }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <ProjectIcon c={p.color} icon={p.icon} size={16} />
              </span>
              <span className="nm">{p.name}</span>
              {shiftHint && i < 9 ? <kbd className="ni-key">{keyCap(`⇧${i + 1}`)}</kbd> : null}
            </button>
          );
        })}
        {!m.projects.length ? <p className="pj-first">{t('tasks.project.firstHint')}</p> : null}
        {adding ? (
          <div className="ni editing">
            <ProjectIcon size={16} />
            <NameInput
              initial=""
              onDone={(v) => {
                setAdding(false);
                if (v?.trim()) void createProject(v.trim()).then((id) => id && openProject(id));
              }}
            />
          </div>
        ) : !m.projects.length ? (
          <button className="ni pj-first-add" onClick={() => setAdding(true)}>
            {I.plus}
            <span className="ni-t">{t('tasks.project.first')}</span>
          </button>
        ) : null}
      </nav>
    </>
  );
}
