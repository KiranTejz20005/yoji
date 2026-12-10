// Sticky notes over the window: pinned ones float above every page, and the sidebar's row opens the list of all of them.
// Every note is read from and written to the backend (convex/stickyNotes.ts); nothing is kept on this computer.
import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react';
import { stickyCreate, stickyRemove, stickyUpdate, useStickyNotes, type AgentConn, type StickyNote } from '../../shared/agentClient';
import { fitBox, newBox, STICKY_COLORS, STICKY_TEXT_MAX, type StickyBox, type StickyColor } from '../../shared/stickyNotes';
import { useT } from '../../shared/i18n/react';
import { t } from '../../shared/i18n';
import { errorText, useAgentConn } from './data';
import { toast } from './store';
import './StickyNotes.css';

/** How long after the last keystroke a note's text is saved; leaving the note saves it at once. */
const SAVE_AFTER = 500;

let open = false;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
function setStickyList(next: boolean): void {
  open = next;
  for (const l of listeners) l();
}
export const toggleStickyList = (): void => setStickyList(!open);
export const useStickyListOpen = (): boolean => useSyncExternalStore(subscribe, () => open);

export const StickyIcon = (): ReactElement => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 13.5 4v5.5l-4 4H4A1.5 1.5 0 0 1 2.5 12z" /><path d="M13.5 9.5H11a1.5 1.5 0 0 0-1.5 1.5v2.5" />
  </svg>
);

const PinIcon = ({ on }: { on: boolean }): ReactElement => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5.5 2.5h5l-.6 4 2.1 2.5H4l2.1-2.5zM8 9v4.5" />
  </svg>
);

const TrashIcon = (): ReactElement => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
  </svg>
);

const fail = (e: unknown): void => void toast(errorText(e), true);

function add(conn: AgentConn, color: StickyColor, count: number): void {
  stickyCreate(conn, { color, box: newBox(count, window.innerWidth, window.innerHeight) }).catch(fail);
}

function remove(conn: AgentConn, note: StickyNote, text: string): void {
  stickyRemove(conn, note._id).then(() => {
    toast(t('sticky.deleted'), false, 'success', {
      label: t('sticky.undo'),
      run: () => void stickyCreate(conn, { color: note.color, text, pinned: note.pinned, box: { x: note.x, y: note.y, w: note.w, h: note.h } }).catch(fail),
    });
  }, fail);
}

/** A note's text as typed, saved a moment after typing stops. Another window's edit shows once this one has nothing unsaved. */
function useNoteText(conn: AgentConn, note: StickyNote): { text: string; type: (v: string) => void; flush: () => void; drop: () => void } {
  const [draft, setDraft] = useState<string | null>(null);
  const pending = useRef<string | null>(null), timer = useRef(0);
  const flush = () => {
    clearTimeout(timer.current);
    const text = pending.current;
    if (text === null) return;
    pending.current = null;
    // The draft stays up until the saved text is back, so the old text never flashes in between.
    stickyUpdate(conn, note._id, { text }).then(() => setDraft((d) => (d === text ? null : d)), (e) => {
      pending.current ??= text;
      fail(e);
    });
  };
  const latest = useRef(flush);
  latest.current = flush;
  useEffect(() => () => latest.current(), []);
  return {
    text: draft ?? note.text,
    type: (text) => {
      setDraft(text);
      pending.current = text;
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => latest.current(), SAVE_AFTER);
    },
    flush,
    drop: () => {
      clearTimeout(timer.current);
      pending.current = null;
    },
  };
}

function Colors({ value, onPick }: { value: string; onPick: (c: StickyColor) => void }): ReactElement {
  const t2 = useT();
  return (
    <div className="st-colors" role="radiogroup" aria-label={t2('sticky.color')}>
      {STICKY_COLORS.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={c === value} aria-label={t2(`sticky.color.${c}`)} title={t2(`sticky.color.${c}`)} className={`st-dot st-${c} ${c === value ? 'on' : ''}`} onClick={() => onPick(c)} />
      ))}
    </div>
  );
}

/** A pinned note: drag it by its top bar, size it by its bottom right corner. */
function FloatingNote({ conn, note, front, onFront }: { conn: AgentConn; note: StickyNote; front: boolean; onFront: () => void }): ReactElement {
  const t2 = useT(), { text, type, flush, drop } = useNoteText(conn, note);
  const [moving, setMoving] = useState<StickyBox | null>(null);
  const box = fitBox(moving ?? note, window.innerWidth, window.innerHeight);

  const drag = (e: ReactPointerEvent<HTMLElement>, mode: 'move' | 'size') => {
    if (e.button !== 0 || (e.target as Element).closest('button')) return;
    e.preventDefault();
    const from = box, x0 = e.clientX, y0 = e.clientY, el = e.currentTarget;
    let last: StickyBox | null = null;
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      const dx = m.clientX - x0, dy = m.clientY - y0;
      last = fitBox(mode === 'move' ? { ...from, x: from.x + dx, y: from.y + dy } : { ...from, w: Math.min(from.w + dx, window.innerWidth - from.x), h: Math.min(from.h + dy, window.innerHeight - from.y) }, window.innerWidth, window.innerHeight);
      setMoving(last);
    };
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      if (!last) return;
      const saved = last;
      stickyUpdate(conn, note._id, { box: saved }).catch(fail).finally(() => setMoving((m) => (m === saved ? null : m)));
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };

  return (
    <section className={`st-note st-${note.color} ${front ? 'front' : ''}`} style={{ left: box.x, top: box.y, width: box.w, height: box.h }} aria-label={t2('sticky.note')} onPointerDownCapture={onFront}>
      <header className="st-bar" onPointerDown={(e) => drag(e, 'move')}>
        <Colors value={note.color} onPick={(color) => stickyUpdate(conn, note._id, { color }).catch(fail)} />
        <button type="button" className="st-btn" aria-label={t2('sticky.unpin')} title={t2('sticky.unpin')} onClick={() => stickyUpdate(conn, note._id, { pinned: false }).catch(fail)}><PinIcon on /></button>
        <button type="button" className="st-btn" aria-label={t2('sticky.delete')} title={t2('sticky.delete')} onClick={() => { drop(); remove(conn, note, text); }}><TrashIcon /></button>
      </header>
      <textarea className="st-text" value={text} maxLength={STICKY_TEXT_MAX} placeholder={t2('sticky.placeholder')} aria-label={t2('sticky.note')} onChange={(e) => type(e.target.value)} onBlur={flush} />
      <div className="st-grip" aria-hidden="true" onPointerDown={(e) => drag(e, 'size')} />
    </section>
  );
}

/** One note in the list, editable there whether or not it is pinned. */
function ListedNote({ conn, note }: { conn: AgentConn; note: StickyNote }): ReactElement {
  const t2 = useT(), { text, type, flush, drop } = useNoteText(conn, note);
  const pinLabel = t2(note.pinned ? 'sticky.unpin' : 'sticky.pin');
  return (
    <li className={`st-item st-${note.color}`}>
      {note.pinned ? (
        <p className="st-preview">{note.text || t2('sticky.blank')}</p>
      ) : (
        <textarea className="st-text" rows={3} value={text} maxLength={STICKY_TEXT_MAX} placeholder={t2('sticky.placeholder')} aria-label={t2('sticky.note')} onChange={(e) => type(e.target.value)} onBlur={flush} />
      )}
      <div className="st-bar">
        <Colors value={note.color} onPick={(color) => stickyUpdate(conn, note._id, { color }).catch(fail)} />
        <button type="button" className="st-btn" aria-pressed={note.pinned} aria-label={pinLabel} title={pinLabel} onClick={() => { flush(); stickyUpdate(conn, note._id, { pinned: !note.pinned }).catch(fail); }}><PinIcon on={note.pinned} /></button>
        <button type="button" className="st-btn" aria-label={t2('sticky.delete')} title={t2('sticky.delete')} onClick={() => { drop(); remove(conn, note, text); }}><TrashIcon /></button>
      </div>
    </li>
  );
}

function StickyList({ conn, notes }: { conn: AgentConn; notes: StickyNote[] | undefined }): ReactElement {
  const t2 = useT();
  return (
    <aside className="st-list" aria-label={t2('sticky.place')} onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), setStickyList(false))}>
      <header className="st-list-head">
        <b>{t2('sticky.place')}</b>
        <button type="button" className="st-btn" aria-label={t2('sticky.close')} title={t2('sticky.close')} onClick={() => setStickyList(false)}>✕</button>
      </header>
      <div className="st-new">
        <span>{t2('sticky.new')}</span>
        <Colors value="" onPick={(color) => add(conn, color, notes?.length ?? 0)} />
      </div>
      {notes && !notes.length ? <p className="st-empty">{t2('sticky.empty')}</p> : null}
      <ul>{[...(notes ?? [])].reverse().map((n) => <ListedNote key={n._id} conn={conn} note={n} />)}</ul>
    </aside>
  );
}

export function StickyNotes(): ReactElement | null {
  const conn = useAgentConn(), notes = useStickyNotes(conn), listOpen = useStickyListOpen();
  const [front, setFront] = useState<string | null>(null);
  const [, resized] = useState(0);
  useEffect(() => {
    const on = () => resized((n) => n + 1);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  if (!conn) return null;
  return (
    <>
      {notes?.filter((n) => n.pinned).map((n) => <FloatingNote key={n._id} conn={conn} note={n} front={front === n._id} onFront={() => setFront(n._id)} />)}
      {listOpen ? <StickyList conn={conn} notes={notes} /> : null}
    </>
  );
}
