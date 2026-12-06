// The Content page: a board that takes each piece of content from Idea to Posted. Drag a card between columns (or
// within one to reorder), tick it to mark it posted, tag it with platforms from the card itself, and click it to set a
// due time, a reminder and notes. Moves show at once and glide into place (useFlip); the server confirms behind them.
// Reminders and the daily digest fire from the main process (src/main/contentNotify.ts). The rules are in src/shared/contentPlan.ts, storage in convex/content.ts.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactElement } from 'react';
import { contentCreate, contentMove, contentRemove, contentSnooze, contentUpdate, useContent, type ContentChange, type ContentRow } from '../../shared/agentClient';
import { applyMove, byStage, dueState, fromInputValue, PLATFORMS, REMIND_OPTIONS, STAGES, toInputValue, type Stage } from '../../shared/contentPlan';
import { t } from '../../shared/i18n';
import { useT } from '../../shared/i18n/react';
import { errorText, useAgentConn } from './data';
import { whenText } from '../../shared/contentWhen';
import { parseWhen, snoozeOptions } from '../../shared/naturalTime';
import { I } from './icons';
import { useFlip } from './motion';
import { toast } from './store';
import './ContentView.css';

/** What went wrong in words you can act on: a backend that has not been updated says so and says what to run. */
const friendly = (e: unknown): string => {
  const text = errorText(e);
  return /could not find public function|content:(list|create|update|move|remove|markReminded)/i.test(text) ? t('content.outdated') : text;
};
const fail = (e: unknown) => toast(friendly(e), false, 'error');
const PLATFORM_NAME: Record<string, string> = { x: 'X', youtube: 'YouTube', instagram: 'Instagram', linkedin: 'LinkedIn', tiktok: 'TikTok', facebook: 'Facebook', threads: 'Threads', reddit: 'Reddit', pinterest: 'Pinterest' };
/** A card shows this many platform pills and "+N" for the rest. */
const PILLS = 3;

type Drop = { stage: Stage; before: string | null } | null;
type Move = { id: string; stage: Stage; before: string | null };

const Pill = ({ p }: { p: string }): ReactElement => <span className={`ct-chip p-${p}`}>{PLATFORM_NAME[p] ?? p}</span>;

/** Platform toggles: every platform as a pill, the chosen ones lit. */
function Platforms({ value, onToggle }: { value: readonly string[]; onToggle: (p: string) => void }): ReactElement {
  return (
    <span className="ct-chips">
      {PLATFORMS.map((p) => <button key={p} type="button" className={`ct-chip p-${p} ${value.includes(p) ? 'on' : ''}`} aria-pressed={value.includes(p)} onClick={() => onToggle(p)}>{PLATFORM_NAME[p]}</button>)}
    </span>
  );
}

/** The "+" on a card: a small menu to tag it with platforms without opening the editor. */
function TagMenu({ card }: { card: ContentRow }): ReactElement {
  const t2 = useT(), conn = useAgentConn(), [open, setOpen] = useState(false), [at, setAt] = useState<{ left: number; top: number }>({ left: 0, top: 0 }), ref = useRef<HTMLSpanElement>(null);
  // The menu is fixed to the window, not the column, so the column's own scrolling can't clip it.
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (open && r) setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - 252)), top: Math.min(r.bottom + 6, window.innerHeight - 180) });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const close = () => setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    window.addEventListener('resize', close);
    document.addEventListener('scroll', close, true);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); window.removeEventListener('resize', close); document.removeEventListener('scroll', close, true); };
  }, [open]);
  const toggle = (p: string) => { if (conn) void contentUpdate(conn, card._id, { platforms: card.platforms.includes(p) ? card.platforms.filter((x) => x !== p) : [...card.platforms, p] }).catch(fail); };
  return (
    <span className="ct-tagmenu" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="ct-tagbtn" aria-label={t2('content.addTag')} aria-expanded={open} title={t2('content.addTag')} onClick={() => setOpen(!open)}>{I.plus}</button>
      {open ? <span className="ct-pop" style={at} role="group" aria-label={t2('content.label.platforms')}><Platforms value={card.platforms} onToggle={toggle} /></span> : null}
    </span>
  );
}

function CardView({ card, open, fresh, dragging, onOpen, drop, setDrop, onDragState, onTick }: {
  card: ContentRow; open: boolean; fresh: boolean; dragging: boolean; onOpen: () => void; drop: Drop; setDrop: (d: Drop) => void; onDragState: (id: string | null) => void; onTick: (done: boolean) => void;
}): ReactElement {
  const t2 = useT();
  const state = dueState(card, Date.now()), done = card.stage === 'posted';
  const above = drop?.stage === card.stage && drop.before === card._id && !dragging;
  const key = (e: KeyboardEvent) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen(); } };
  return (
    <div
      className={`ct-card ${open ? 'open' : ''} ${above ? 'drop-above target' : ''} ${done ? 'done' : ''} ${fresh ? 'fresh' : ''} ${dragging ? 'dragging' : ''}`}
      data-flip={card._id}
      role="button"
      tabIndex={0}
      draggable
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', card._id); onDragState(card._id); }}
      onDragEnd={() => { onDragState(null); setDrop(null); }}
      onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setDrop({ stage: card.stage, before: e.clientY < r.top + r.height / 2 ? card._id : nextOf(e.currentTarget) }); }}
      onClick={onOpen}
      onKeyDown={key}
    >
      <span className="ct-top">
        <label className="ct-check" onClick={(e) => e.stopPropagation()} title={done ? t2('content.reopen') : t2('content.markPosted')}>
          <input type="checkbox" checked={done} aria-label={done ? t2('content.reopen') : t2('content.markPosted')} onChange={(e) => onTick(e.target.checked)} />
          <span className="ct-box" aria-hidden="true"><svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 6.4 5 8.8l4.5-5.2" /></svg></span>
        </label>
        <span className="ct-title">{card.title}</span>
      </span>
      {card.notes ? <span className="ct-notes">{card.notes}</span> : null}
      <span className="ct-meta">
        {card.platforms.slice(0, PILLS).map((p) => <Pill key={p} p={p} />)}
        {card.platforms.length > PILLS ? <span className="ct-chip more" title={card.platforms.slice(PILLS).map((p) => PLATFORM_NAME[p]).join(', ')}>+{card.platforms.length - PILLS}</span> : null}
        <TagMenu card={card} />
        {card.dueAt !== null && !done ? (
          <span className={`ct-due ${state}`} title={t2('content.dueOn', { when: whenText(card.dueAt) })}>
            {I.clock}<span>{state === 'overdue' ? t2('content.overdue') : whenText(card.dueAt)}</span>
            {card.remindBefore !== null ? <span className="ct-bell" aria-hidden="true">●</span> : null}
          </span>
        ) : null}
      </span>
    </div>
  );
}

/** The id of the card after this one in its column, or null for the last: a drop on a card's lower half goes after it. */
function nextOf(el: HTMLElement): string | null {
  let n = el.nextElementSibling as HTMLElement | null;
  while (n && !n.dataset.flip) n = n.nextElementSibling as HTMLElement | null;
  return n?.dataset.flip ?? null;
}

function Editor({ card, onClose }: { card: ContentRow; onClose: () => void }): ReactElement {
  const t2 = useT(), conn = useAgentConn();
  const [title, setTitle] = useState(card.title), [notes, setNotes] = useState(card.notes);
  const save = (change: ContentChange) => { if (conn) void contentUpdate(conn, card._id, change).catch(fail); };
  const [quickDue, setQuickDue] = useState(''), [quickSnooze, setQuickSnooze] = useState(''), [unread, setUnread] = useState<'due' | 'snooze' | null>(null);
  const dueAt = parseWhen(quickDue), snoozeAt = parseWhen(quickSnooze);
  const setDue = () => { if (dueAt === null) return setUnread('due'); setUnread(null); setQuickDue(''); save({ dueAt }); };
  const snooze = (until: number) => {
    if (!conn) return;
    void contentSnooze(conn, card._id, until).then(() => { setUnread(null); setQuickSnooze(''); toast(t('content.snooze.done', { when: whenText(until) }), false, 'success'); }, fail);
  };
  const canSnooze = card.dueAt !== null && card.remindBefore !== null && card.stage !== 'posted';
  const togglePlatform = (p: string) => save({ platforms: card.platforms.includes(p) ? card.platforms.filter((x) => x !== p) : [...card.platforms, p] });
  return (
    <aside className="ct-editor" aria-label={card.title}>
      <header>
        <input className="ct-edit-title" value={title} aria-label={t2('content.label.title')} onChange={(e) => setTitle(e.target.value)} onBlur={() => { if (title.trim() && title !== card.title) save({ title }); else setTitle(card.title); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <button className="btn icon ghost" onClick={onClose} aria-label={t2('content.close')}>{I.x}</button>
      </header>
      <div className="ct-field"><span>{t2('content.label.platforms')}</span><Platforms value={card.platforms} onToggle={togglePlatform} /></div>
      <label className="ct-field"><span>{t2('content.label.due')}</span>
        <span className="ct-row">
          <input type="datetime-local" value={toInputValue(card.dueAt)} onChange={(e) => save({ dueAt: fromInputValue(e.target.value) })} />
          {card.dueAt !== null ? <button type="button" className="btn ghost" onClick={() => save({ dueAt: null })}>{t2('content.clearDue')}</button> : null}
        </span>
      </label>
      <label className="ct-field"><span>{t2('content.due.type')}</span>
        <input type="text" value={quickDue} placeholder={t2('content.due.hint')} aria-invalid={unread === 'due'} onChange={(e) => { setQuickDue(e.target.value); setUnread(null); }} onKeyDown={(e) => { if (e.key === 'Enter') setDue(); }} />
        {quickDue.trim() ? <small>{unread === 'due' || dueAt === null ? t2('content.due.unknown') : t2('content.due.preview', { when: whenText(dueAt) })}</small> : null}
      </label>
      <label className="ct-field"><span>{t2('content.label.remind')}</span>
        <select disabled={card.dueAt === null} value={card.remindBefore ?? 'none'} onChange={(e) => save({ remindBefore: e.target.value === 'none' ? null : Number(e.target.value) })}>
          <option value="none">{t2('content.remind.none')}</option>
          {REMIND_OPTIONS.map((m) => <option key={m} value={m}>{t2(`content.remind.${m}`)}</option>)}
        </select>
        {card.dueAt === null ? <small>{t2('content.needsDue')}</small> : null}
      </label>
      {canSnooze ? (
        <div className="ct-field"><span>{t2('content.snooze.label')}</span>
          <span className="ct-row">
            {snoozeOptions().map((o) => <button key={o.id} type="button" className="btn ghost" onClick={() => snooze(o.at)}>{t2(`content.snooze.${o.id}`)}</button>)}
          </span>
          <input type="text" value={quickSnooze} placeholder={t2('content.snooze.hint')} aria-invalid={unread === 'snooze'} onChange={(e) => { setQuickSnooze(e.target.value); setUnread(null); }} onKeyDown={(e) => { if (e.key !== 'Enter') return; if (snoozeAt === null) setUnread('snooze'); else snooze(snoozeAt); }} />
          {quickSnooze.trim() ? <small>{snoozeAt === null ? t2('content.due.unknown') : t2('content.due.preview', { when: whenText(snoozeAt) })}</small> : null}
        </div>
      ) : null}
      <label className="ct-field grow"><span>{t2('content.label.notes')}</span>
        <textarea value={notes} placeholder={t2('content.notesPlaceholder')} onChange={(e) => setNotes(e.target.value)} onBlur={() => { if (notes !== card.notes) save({ notes }); }} />
      </label>
      <footer>
        <button className="btn ghost danger" onClick={() => { if (conn) void contentRemove(conn, card._id).then(() => { toast(t('content.deleted'), false, 'success'); onClose(); }, fail); }}>{t2('content.delete')}</button>
      </footer>
    </aside>
  );
}

/** A new piece: its title, and the platforms it is for, picked before it is added. Enter adds it and keeps the box open for the next. */
function AddBox({ stage, onDone }: { stage: Stage; onDone: () => void }): ReactElement {
  const t2 = useT(), conn = useAgentConn(), input = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(''), [tags, setTags] = useState<string[]>([]);
  useEffect(() => input.current?.focus(), []);
  const submit = (): void => {
    const title = text.trim();
    if (!title || !conn) return;
    setText('');
    void contentCreate(conn, title, stage, tags).catch(fail);
  };
  return (
    <div className="ct-add" ref={box} onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node | null)) { submit(); onDone(); } }}>
      <input ref={input} className="ct-add-input" value={text} placeholder={t2('content.newPlaceholder')} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') { setText(''); onDone(); } }} />
      <Platforms value={tags} onToggle={(p) => setTags(tags.includes(p) ? tags.filter((x) => x !== p) : [...tags, p])} />
    </div>
  );
}

export function ContentView(): ReactElement {
  const t2 = useT(), conn = useAgentConn(), rows = useContent(conn);
  const [open, setOpen] = useState<string | null>(null), [adding, setAdding] = useState<Stage | null>(null), [drop, setDrop] = useState<Drop>(null), [dragging, setDragging] = useState<string | null>(null);
  // Moves still waiting on the server, laid over its rows so a card lands the moment you drop it.
  const [pending, setPending] = useState<Move[]>([]);
  const shown = useMemo(() => pending.reduce((list, m) => applyMove(list, m.id, m.stage, m.before), rows ?? []), [rows, pending]);
  const grouped = useMemo(() => byStage(shown), [shown]);
  const opened = shown.find((r) => r._id === open) ?? null;
  const board = useRef<HTMLDivElement>(null);
  useFlip(board);
  // Cards that arrive after the board first showed get a short entrance; the first load and moves between columns do not.
  const known = useRef<Set<string> | null>(null);
  const fresh = known.current ? new Set(shown.filter((c) => !known.current!.has(c._id)).map((c) => c._id)) : new Set<string>();
  useEffect(() => { if (rows) known.current = new Set(rows.map((c) => c._id)); }, [rows]);

  const move = (id: string, stage: Stage, before: string | null): void => {
    if (!conn || before === id) return;
    const m: Move = { id, stage, before };
    setPending((p) => [...p, m]);
    void contentMove(conn, id, stage, before).catch(fail).finally(() => setPending((p) => p.filter((x) => x !== m)));
  };
  const dropOn = (stage: Stage) => (e: DragEvent): void => {
    e.preventDefault();
    const id = dragging, at = drop?.stage === stage ? drop.before : null;
    setDragging(null);
    setDrop(null);
    if (id) move(id, stage, at);
  };
  return (
    <section className="view ct">
      <header className="ct-head"><h1>{t2('content.place')}</h1><p>{t2('content.subtitle')}</p></header>
      <div className="ct-body">
        <div className="ct-board" ref={board}>
          {STAGES.map((stage) => {
            const list = grouped[stage], hot = drop?.stage === stage && !!dragging;
            return (
              <div key={stage} className={`ct-col ${hot ? 'hot' : ''}`} onDragOver={(e) => { if (!dragging) return; e.preventDefault(); setDrop({ stage, before: null }); }} onDrop={dropOn(stage)}>
                <header>
                  <h2>{t2(`content.stage.${stage}`)}<span>{list.length}</span></h2>
                  <button className="btn icon ghost" aria-label={t2('content.addIn', { stage: t2(`content.stage.${stage}`) })} onClick={() => setAdding(stage)}>{I.plus}</button>
                </header>
                <div className="ct-list">
                  {list.map((c) => (
                    <CardView
                      key={c._id} card={c} open={open === c._id} fresh={fresh.has(c._id)} dragging={dragging === c._id}
                      onOpen={() => setOpen(open === c._id ? null : c._id)} drop={drop} setDrop={setDrop} onDragState={setDragging}
                      onTick={(done) => move(c._id, done ? 'posted' : 'toPost', null)}
                    />
                  ))}
                  {hot && drop?.before === null ? <div className="ct-drop-end" /> : null}
                  {adding === stage ? <AddBox stage={stage} onDone={() => setAdding(null)} /> : null}
                  {!list.length && adding !== stage && !hot ? <p className="ct-empty">{t2('content.empty')}</p> : null}
                </div>
              </div>
            );
          })}
        </div>
        {opened ? <Editor key={opened._id} card={opened} onClose={() => setOpen(null)} /> : null}
      </div>
    </section>
  );
}
