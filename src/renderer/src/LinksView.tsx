// The Resources page: folders that hold links you paste, files you upload and notes you write, each with comments.
// Links are filed by what they are useful for (build, learn, design…); folders can be renamed, recoloured and added to.
// What counts as a link, its folder and a folder's colours are in src/shared/linkLibrary.ts; Convex keeps everything
// (convex/links.ts for links and folders, convex/resources.ts for files, notes and comments).
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent, type CSSProperties, type DragEvent, type ReactElement, type ReactNode } from 'react';
import {
  commentAdd, commentEdit, resourceMetaSet, useResourceMeta, type ResourceMeta, commentRemove, linkFolderRemove, linkFolderSave, linkRename, linksAdd, linksMove, linksRefresh, linksRemove, noteCreate, noteRemove, noteSave, resourceFileRemove, resourceFileRename, resourceMove,
  useLinkFolders, useLinkLibrary, useResourceComments, useResourceFiles, useResourceNotes,
  type AgentConn, type LinkRow, type ResourceComment, type ResourceFile, type ResourceNote,
} from '../../shared/agentClient';
import { cleanFileName, viewerKind } from '../../shared/fileLibrary';
import {
  buildItems, categorize, cleanTag, COMMENT_MAX, PROGRESS_STATUSES, dragPayload, extractUrls, FOLDER_COLORS, hostOf, isCategory, itemCounts, mergeFolders, readDrag, searchItems,
  type ItemKind, type LinkFolder, type ResourceItem,
} from '../../shared/linkLibrary';
import { fileLabel, fileSize } from '../../shared/uploads';
import { t } from '../../shared/i18n';
import { useT } from '../../shared/i18n/react';
import { FileTile } from './attachFiles';
import { errorText, useAgentConn } from './data';
import { dismissUpload, getUploads, subscribeUploads, uploadToResources } from './fileUploads';
import { DRAG, MoreMenu, NameField, useDropTarget, type MenuItem } from './FilesView';
import { FileViewer, openInApp, saveFile } from './FileViewer';
import { documentsModule } from './editorModules';
import { noteSource } from './noteSource';
import { I } from './icons';
import { openExternal } from './integrationsData';
import { ConfirmDisconnect } from './layers/SettingsIntegrations';
import { openInSplit, useSplitShown } from './splitActions';
import { setUI, toast, usePaneLive, useUI } from './store';
import './FilesView.css';
import './LinksView.css';

const fail = (e: unknown) => toast(errorText(e), false, 'error');
const day = (ms: number) => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(ms);
const stamp = (ms: number) => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(ms);
const tint = (color: string): CSSProperties => ({ ['--fc' as string]: color });
const hasFiles = (e: DragEvent) => [...e.dataTransfer.types].includes('Files');

const Glyph = ({ children }: { children: ReactElement | ReactElement[] }): ReactElement => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const CommentGlyph = (): ReactElement => <Glyph><path d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8.2L5.5 14v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z" /></Glyph>;
const NoteGlyph = (): ReactElement => <Glyph><path d="M4 2h5.5L13 5.5V13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" /><path d="M9.5 2v3.5H13M5.5 8.5h5M5.5 11h3.5" /></Glyph>;
const UploadGlyph = (): ReactElement => <Glyph><path d="M8 10.5V2.5M5 5.2 8 2.5l3 2.7M2.5 10v2.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V10" /></Glyph>;

/** The folder's name: what you named it, or the built-in name. */
function useFolderName(): (f: Pick<LinkFolder, 'key' | 'name'>) => string {
  const t2 = useT();
  return (f) => f.name || (isCategory(f.key) ? t2(`links.cat.${f.key}`) : t2('links.cat.other'));
}

/** A folder drawn with a back, a few sheets and a front flap that tips open when hovered, focused or dragged over. */
function FolderArt({ color, open, count }: { color: string; open?: boolean; count: number }): ReactElement {
  return (
    <span className={`lk-art ${open ? 'open' : ''}`} style={tint(color)} aria-hidden="true">
      <span className="lk-back" />
      {count > 0 ? <span className="lk-sheet s1" /> : null}
      {count > 1 ? <span className="lk-sheet s2" /> : null}
      {count > 2 ? <span className="lk-sheet s3" /> : null}
      <span className="lk-front" />
    </span>
  );
}

/** A row of colour swatches; the picked one is ringed. */
function Swatches({ value, onPick, label }: { value: string; onPick: (c: string) => void; label: string }): ReactElement {
  return (
    <div className="lk-swatches" role="radiogroup" aria-label={label}>
      <div className="fl-menu-h lk-swatch-h" role="presentation">{label}</div>
      {FOLDER_COLORS.map((c, i) => (
        <button key={c} role="radio" aria-checked={value === c} aria-label={`${label} ${i + 1}`} className={value === c ? 'on' : ''} style={tint(c)} onClick={(e) => (e.stopPropagation(), onPick(c))} />
      ))}
    </div>
  );
}

function FolderCard({ folder, count, onMoveIn, onFiles, conn, renaming, setRenaming, onOpen, onDelete }: {
  folder: LinkFolder; count: number; onMoveIn: (kind: ItemKind, id: string, folder: string) => void; onFiles: (files: File[], folder: string) => void; conn: AgentConn;
  renaming: boolean; setRenaming: (k: string | null) => void; onOpen: () => void; onDelete: () => void;
}): ReactElement {
  const t2 = useT(), nameOf = useFolderName(), name = nameOf(folder);
  const drop = useDropTarget((raw) => {
    const d = readDrag(raw);
    if (d) onMoveIn(d.kind, d.id, folder.key);
  });
  const [over, setOver] = useState(false);
  const save = (change: { name?: string; color?: string }) => void linkFolderSave(conn, { key: folder.key, ...change }).catch(fail);
  const items: MenuItem[] = [
    { key: 'open', label: t2('links.openFolder'), icon: I.enter, run: onOpen },
    { key: 'rename', label: t2('links.renameFolder'), icon: I.pencil, run: () => setRenaming(folder.key) },
    ...(!folder.custom && folder.name ? [{ key: 'reset', label: t2('links.resetName'), icon: I.left, run: () => save({ name: '' }) }] : []),
    ...(folder.custom ? [{ key: 'del', label: t2('links.deleteFolder'), icon: I.trash, danger: true, sep: true, run: onDelete }] : []),
  ];
  const hot = drop.hot || over;
  return (
    <div
      className={`lk-folder ${hot ? 'hot' : ''}`}
      style={tint(folder.color)}
      {...drop.props}
      onDragEnter={(e) => (hasFiles(e) ? (e.preventDefault(), setOver(true)) : drop.props.onDragEnter(e))}
      onDragOver={(e) => (hasFiles(e) ? (e.preventDefault(), (e.dataTransfer.dropEffect = 'copy')) : drop.props.onDragOver(e))}
      onDragLeave={(e) => (!e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false), drop.props.onDragLeave(e))}
      onDrop={(e) => {
        if (hasFiles(e)) {
          e.preventDefault();
          e.stopPropagation();
          setOver(false);
          onFiles([...e.dataTransfer.files], folder.key);
        } else drop.props.onDrop(e);
      }}
    >
      <button className="lk-folder-main" onClick={onOpen} aria-label={`${name}, ${t2('links.items', { count })}`} title={isCategory(folder.key) && !folder.name ? t2(`links.hint.${folder.key}`) : name}>
        <FolderArt color={folder.color} open={hot} count={count} />
        {renaming ? (
          <NameField value={name} label={t2('links.folderName')} onCancel={() => setRenaming(null)} onSave={(v) => (setRenaming(null), save({ name: v }))} />
        ) : (
          <span className="lk-folder-name">{name}</span>
        )}
        <span className="lk-folder-n">{t2('links.items', { count })}</span>
      </button>
      <MoreMenu className="lk-more" label={t2('links.folderMore', { name })} items={items} extra={<Swatches value={folder.color} label={t2('links.color')} onPick={(c) => save({ color: c })} />} />
    </div>
  );
}

function NewFolder({ onDone }: { onDone: (name: string | null) => void }): ReactElement {
  const t2 = useT();
  return (
    <div className="lk-folder new" style={tint(FOLDER_COLORS[6])}>
      <div className="lk-folder-main">
        <FolderArt color={FOLDER_COLORS[6]} open count={0} />
        <NameField value="" label={t2('links.folderName')} onCancel={() => onDone(null)} onSave={onDone} />
        <span className="lk-folder-n">{t2('links.newFolderHint')}</span>
      </div>
    </div>
  );
}

/** A site's icon, or its first letter while there is none or it doesn't load. */
function SiteIcon({ icon, host }: { icon?: string | null; host: string }): ReactElement {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [icon]);
  return (
    <span className="lk-badge" aria-hidden="true">
      {icon && !broken ? <img src={icon} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" draggable={false} onError={() => setBroken(true)} /> : (host[0] ?? '?').toUpperCase()}
    </span>
  );
}

/** On a card: how far along it is and its first tags. Plain text, since the card is one button. */
function MetaLine({ meta }: { meta?: ResourceMeta }): ReactElement | null {
  const t2 = useT();
  if (!meta || (meta.status === 'todo' && !meta.tags.length)) return null;
  return (
    <span className="lk-metaline">
      {meta.status !== 'todo' ? <span className={`lk-prog ${meta.status}`} role="img" aria-label={`${t2('links.progress')}: ${t2(`links.status.${meta.status}`)} ${meta.percent}%`}><i style={{ width: `${meta.percent}%` }} /><em>{meta.status === 'done' ? t2('links.status.done') : `${meta.percent}%`}</em></span> : null}
      {meta.tags.slice(0, 3).map((tag) => <span className="lk-tag" key={tag}>#{tag}</span>)}
      {meta.tags.length > 3 ? <span className="lk-tag">+{meta.tags.length - 3}</span> : null}
    </span>
  );
}

/** What every card shares: a place to drag from, the tint of its folder, a comment count and a ⋮ menu. */
function Card({ item, home, comments, meta, onComments, onOpen, label, icon, title, sub, renaming, items, children }: {
  item: ResourceItem; home: LinkFolder; comments: number; meta?: ResourceMeta; onComments: () => void; onOpen: () => void; label: string; icon: ReactElement; title: ReactElement; sub: ReactElement; renaming: boolean; items: MenuItem[]; children?: ReactElement | null;
}): ReactElement {
  const t2 = useT(), [dragging, setDragging] = useState(false);
  return (
    <div
      className={`lk-card ${item.kind} ${dragging ? 'dragging' : ''}`}
      style={tint(home.color)}
      draggable={!renaming}
      onDragStart={(e) => (e.dataTransfer.setData(DRAG, dragPayload(item.kind, item.id)), (e.dataTransfer.effectAllowed = 'move'), setDragging(true))}
      onDragEnd={() => setDragging(false)}
    >
      <button className="lk-main" onClick={onOpen} aria-label={label}>
        {icon}
        <span className="lk-text">
          {title}
          {children}
          {sub}
          <MetaLine meta={meta} />
        </span>
      </button>
      <button className={`lk-chat ${comments ? 'has' : ''}`} onClick={onComments} aria-label={t2('links.commentsOn', { name: item.title })} title={t2('links.comments')}>
        <CommentGlyph />{comments ? <span>{comments}</span> : null}
      </button>
      <MoreMenu className="lk-more" label={t2('links.more', { name: item.title })} items={items} />
    </div>
  );
}

const moveItems = (folders: LinkFolder[], homeKey: string, nameOf: (f: LinkFolder) => string, heading: string, run: (key: string) => void): MenuItem[] =>
  folders.filter((f) => f.key !== homeKey).map((f) => ({ key: `to-${f.key}`, label: nameOf(f), dot: f.color, group: heading, run: () => run(f.key) }));

interface Common { folders: LinkFolder[]; conn: AgentConn; showFolder: boolean; comments: number; meta?: ResourceMeta; renaming: boolean; setRenaming: (id: string | null) => void; onComments: () => void; onDelete: () => void }

function LinkCard({ item, link, folders, conn, showFolder, comments, meta, renaming, setRenaming, onComments, onDelete }: Common & { item: ResourceItem; link: LinkRow }): ReactElement {
  const t2 = useT(), nameOf = useFolderName();
  const host = hostOf(link.url);
  const home = folders.find((f) => f.key === item.folder) ?? folders.find((f) => f.key === 'other')!;
  const items: MenuItem[] = [
    { key: 'open', label: t2('links.open'), icon: I.external, run: () => openExternal(link.url) },
    { key: 'copy', label: t2('links.copy'), icon: I.link, run: () => void navigator.clipboard.writeText(link.url).then(() => toast(t('links.copied'), false, 'success'), fail) },
    { key: 'comments', label: t2('links.comments'), icon: <CommentGlyph />, run: onComments },
    { key: 'rename', label: t2('links.rename'), icon: I.pencil, run: () => setRenaming(link._id) },
    { key: 'refresh', label: t2('links.refresh'), icon: I.enter, run: () => void linksRefresh(conn, [link._id]).then(() => toast(t('links.refreshing'), false, 'success'), fail) },
    ...moveItems(folders, home.key, nameOf, t2('links.moveTo'), (k) => void linksMove(conn, [link._id], k).catch(fail)),
    { key: 'del', label: t2('links.delete'), icon: I.trash, danger: true, sep: true, run: onDelete },
  ];
  return (
    <Card
      item={item} home={home} comments={comments} meta={meta} onComments={onComments} onOpen={() => openExternal(link.url)} renaming={renaming} items={items}
      label={`${t2('links.open')} ${link.title}`}
      icon={<SiteIcon icon={link.icon} host={host} />}
      title={renaming ? <NameField value={link.title} label={t2('links.titleField')} onCancel={() => setRenaming(null)} onSave={(v) => (setRenaming(null), void linkRename(conn, link._id, v).catch(fail))} /> : <b title={link.title}>{link.title}</b>}
      sub={<span className="lk-sub" title={link.url}>{showFolder ? <i className="lk-dot" /> : null}{showFolder ? `${nameOf(home)} · ` : ''}{host} · {day(link.createdAt)}</span>}
    >
      {link.description ? <span className="lk-desc" title={link.description}>{link.description}</span> : null}
    </Card>
  );
}

function FileCard({ item, file, folders, conn, showFolder, comments, meta, renaming, setRenaming, onComments, onDelete, onPreview, onSplit }: Common & { item: ResourceItem; file: ResourceFile; onPreview: () => void; onSplit: () => void }): ReactElement {
  const t2 = useT(), nameOf = useFolderName();
  const home = folders.find((f) => f.key === item.folder) ?? folders.find((f) => f.key === 'other')!;
  const picture = viewerKind(file) === 'image' && file.url ? file.url : null;
  const items: MenuItem[] = [
    { key: 'open', label: t2('links.preview'), icon: I.enter, run: onPreview },
    { key: 'split', label: t2('shell.split.open'), icon: I.split, run: onSplit },
    { key: 'app', label: t2('files.openApp'), icon: I.external, run: () => openInApp(file) },
    { key: 'dl', label: t2('files.download'), icon: I.download, run: () => saveFile(file) },
    { key: 'comments', label: t2('links.comments'), icon: <CommentGlyph />, run: onComments },
    { key: 'rename', label: t2('links.rename'), icon: I.pencil, run: () => setRenaming(file._id) },
    ...moveItems(folders, home.key, nameOf, t2('links.moveTo'), (k) => void resourceMove(conn, 'file', file._id, k).catch(fail)),
    { key: 'del', label: t2('links.delete'), icon: I.trash, danger: true, sep: true, run: onDelete },
  ];
  return (
    <Card
      item={item} home={home} comments={comments} meta={meta} onComments={onComments} onOpen={onPreview} renaming={renaming} items={items}
      label={`${t2('links.preview')} ${file.name}`}
      icon={<span className="lk-badge file" aria-hidden="true">{picture ? <img className="cover" src={picture} alt="" loading="lazy" draggable={false} /> : <FileTile name={file.name} type={file.type} />}</span>}
      title={renaming ? <NameField value={file.name} label={t2('files.fileName')} onCancel={() => setRenaming(null)} onSave={(v) => (setRenaming(null), void resourceFileRename(conn, file._id, cleanFileName(v)).catch(fail))} /> : <b title={file.name}>{file.name}</b>}
      sub={<span className="lk-sub">{showFolder ? <i className="lk-dot" /> : null}{showFolder ? `${nameOf(home)} · ` : ''}{fileLabel(file)} · {fileSize(file.size)} · {day(file.createdAt)}</span>}
    />
  );
}

function NoteCard({ item, note, folders, conn, showFolder, comments, meta, renaming, setRenaming, onComments, onDelete, onOpen, onSplit }: Common & { item: ResourceItem; note: ResourceNote; onOpen: () => void; onSplit: () => void }): ReactElement {
  const t2 = useT(), nameOf = useFolderName();
  const home = folders.find((f) => f.key === item.folder) ?? folders.find((f) => f.key === 'other')!;
  const items: MenuItem[] = [
    { key: 'open', label: t2('links.openNote'), icon: I.enter, run: onOpen },
    { key: 'split', label: t2('shell.split.open'), icon: I.split, run: onSplit },
    { key: 'comments', label: t2('links.comments'), icon: <CommentGlyph />, run: onComments },
    { key: 'rename', label: t2('links.rename'), icon: I.pencil, run: () => setRenaming(note._id) },
    ...moveItems(folders, home.key, nameOf, t2('links.moveTo'), (k) => void resourceMove(conn, 'note', note._id, k).catch(fail)),
    { key: 'del', label: t2('links.delete'), icon: I.trash, danger: true, sep: true, run: onDelete },
  ];
  const snippet = note.body.replace(/\s+/g, ' ').trim();
  return (
    <Card
      item={item} home={home} comments={comments} meta={meta} onComments={onComments} onOpen={onOpen} renaming={renaming} items={items}
      label={`${t2('links.openNote')} ${note.title}`}
      icon={<span className="lk-badge note" aria-hidden="true"><NoteGlyph /></span>}
      title={renaming ? <NameField value={note.title} label={t2('links.noteTitle')} onCancel={() => setRenaming(null)} onSave={(v) => (setRenaming(null), void noteSave(conn, note._id, { title: v }).catch(fail))} /> : <b title={note.title}>{note.title}</b>}
      sub={<span className="lk-sub">{showFolder ? <i className="lk-dot" /> : null}{showFolder ? `${nameOf(home)} · ` : ''}{t2('links.note')} · {day(note.updatedAt)}</span>}
    >
      {snippet ? <span className="lk-desc">{snippet}</span> : null}
    </Card>
  );
}

/** An item's hand-set progress (status and percent) and its tags, edited where you read its comments. */
function MetaEditor({ kind, itemId, meta, allTags, conn, onFind }: { kind: ItemKind; itemId: string; meta?: ResourceMeta; allTags: string[]; conn: AgentConn; onFind: (tag: string) => void }): ReactElement {
  const t2 = useT(), [draft, setDraft] = useState<number | null>(null), [tag, setTag] = useState('');
  const status = meta?.status ?? 'todo', percent = draft ?? meta?.percent ?? 0, tags = meta?.tags ?? [];
  useEffect(() => setDraft(null), [meta?.percent]);
  const set = (change: { tags?: string[]; status?: 'todo' | 'doing' | 'done'; percent?: number }) => void resourceMetaSet(conn, kind, itemId, change).catch(fail);
  const commit = () => { if (draft !== null && draft !== (meta?.percent ?? 0)) set({ percent: draft }); else setDraft(null); };
  const addTag = () => { const v = cleanTag(tag); setTag(''); if (v && !tags.includes(v)) set({ tags: [...tags, v] }); };
  return (
    <section className="lk-meta" aria-label={t2('links.progress')}>
      <h3>{t2('links.progress')} <span>{percent}%</span></h3>
      <div className="lk-seg" role="group" aria-label={t2('links.progress')}>
        {PROGRESS_STATUSES.map((st) => <button key={st} type="button" className={status === st ? 'on' : ''} aria-pressed={status === st} onClick={() => set({ status: st })}>{t2(`links.status.${st}`)}</button>)}
      </div>
      <input className="lk-range" type="range" min={0} max={100} step={5} value={percent} aria-label={t2('links.percentLabel')} style={{ '--p': `${percent}%` } as CSSProperties}
        onChange={(e) => setDraft(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
      <h3>{t2('links.tags')} <span>{tags.length}</span></h3>
      <div className="lk-tags">
        {tags.map((tg) => (
          <span className="lk-tag on" key={tg}>
            <button type="button" className="lk-tag-t" title={t2('links.tagFind', { tag: tg })} onClick={() => onFind(tg)}>#{tg}</button>
            <button type="button" className="lk-tag-x" aria-label={t2('links.tagRemove', { tag: tg })} onClick={() => set({ tags: tags.filter((x) => x !== tg) })}>×</button>
          </span>
        ))}
        <input className="lk-tag-in" list="lk-tag-list" value={tag} maxLength={30} placeholder={t2('links.tagAdd')} aria-label={t2('links.tagAdd')}
          onChange={(e) => setTag(e.target.value.replace(/,/g, ''))}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } else if (e.key === ',') { e.preventDefault(); addTag(); } else if (e.key === 'Backspace' && !tag && tags.length) set({ tags: tags.slice(0, -1) }); }} onBlur={addTag} />
        <datalist id="lk-tag-list">{allTags.filter((x) => !tags.includes(x)).map((x) => <option key={x} value={x} />)}</datalist>
      </div>
    </section>
  );
}

/** The comments on one item, with a box to add another. */
function Comments({ kind, itemId, list, conn }: { kind: ItemKind; itemId: string; list: ResourceComment[]; conn: AgentConn }): ReactElement {
  const t2 = useT();
  const [text, setText] = useState(''), [editing, setEditing] = useState<string | null>(null), [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' });
  }, [list.length]);
  const post = () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    void commentAdd(conn, kind, itemId, text).then(() => setText(''), fail).finally(() => setBusy(false));
  };
  const saveEdit = (id: string) => void commentEdit(conn, id, draft).then(() => setEditing(null), fail);
  return (
    <section className="lk-cm" aria-label={t2('links.comments')}>
      <h3>{t2('links.comments')} <span>{list.length}</span></h3>
      {list.length ? (
        <ul>
          {list.map((c) => (
            <li key={c._id}>
              {editing === c._id ? (
                <div className="lk-cm-edit">
                  <textarea
                    autoFocus
                    value={draft}
                    maxLength={COMMENT_MAX}
                    aria-label={t2('links.editComment')}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Escape') setEditing(null);
                      else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') (e.preventDefault(), saveEdit(c._id));
                    }}
                  />
                  <span>
                    <button className="btn ghost" onClick={() => setEditing(null)}>{t2('links.cancel')}</button>
                    <button className="btn pri" disabled={!draft.trim()} onClick={() => saveEdit(c._id)}>{t2('links.save')}</button>
                  </span>
                </div>
              ) : (
                <>
                  <p>{c.text}</p>
                  <footer>
                    <time dateTime={new Date(c.createdAt).toISOString()}>{stamp(c.createdAt)}{c.editedAt ? ` · ${t2('links.edited')}` : ''}</time>
                    <button onClick={() => (setEditing(c._id), setDraft(c.text))}>{t2('links.edit')}</button>
                    <button className="danger" onClick={() => void commentRemove(conn, c._id).catch(fail)}>{t2('links.delete')}</button>
                  </footer>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="lk-cm-none">{t2('links.noComments')}</p>
      )}
      <div ref={end} />
      <div className="lk-cm-add">
        <textarea
          value={text}
          rows={2}
          maxLength={COMMENT_MAX}
          placeholder={t2('links.commentPlaceholder')}
          aria-label={t2('links.commentPlaceholder')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') (e.preventDefault(), post());
          }}
        />
        <button className="btn pri" disabled={!text.trim() || busy} onClick={post}>{t2('links.comment')}</button>
      </div>
    </section>
  );
}

interface Open { kind: ItemKind; id: string }

/** The side panel for a link or a file: what it is, what you can do with it, and its comments. */
function Panel({ open, item, link, file, home, comments, meta, allTags, onFind, conn, live, onClose, onPreview, onSplit, onDelete }: {
  open: Open; item: ResourceItem; link?: LinkRow; file?: ResourceFile; home: LinkFolder; comments: ResourceComment[]; meta?: ResourceMeta; allTags: string[]; onFind: (tag: string) => void; conn: AgentConn; live: boolean; onClose: () => void; onPreview: () => void; onSplit?: () => void; onDelete: () => void;
}): ReactElement {
  const t2 = useT(), nameOf = useFolderName(), root = useRef<HTMLElement>(null);
  const liveRef = useRef(live);
  liveRef.current = live;
  useEffect(() => {
    if (live) root.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (!liveRef.current) return;
      if (e.key !== 'Escape' || (e.target instanceof HTMLElement && e.target.closest('.lk-cm-edit'))) return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, [onClose, live]);
  const picture = file && viewerKind(file) === 'image' && file.url ? file.url : null;
  return (
    <div className="lk-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside ref={root} className="lk-panel" style={tint(home.color)} role="dialog" aria-modal="true" aria-label={item.title} tabIndex={-1}>
        <header>
          <span className="lk-panel-kind"><i className="lk-dot" />{nameOf(home)} · {t2(`links.kind.${item.kind}`)}</span>
          <button className="btn ghost icon" aria-label={t2('files.close')} onClick={onClose}>{I.x}</button>
        </header>
        <div className="lk-panel-body">
          {link ? (
            <div className="lk-detail">
              <div className="lk-detail-head"><SiteIcon icon={link.icon} host={hostOf(link.url)} /><b>{link.title}</b></div>
              {link.description ? <p>{link.description}</p> : null}
              <a className="lk-url" href={link.url} onClick={(e) => (e.preventDefault(), openExternal(link.url))}>{link.url}</a>
              <div className="lk-actions">
                <button className="btn pri" onClick={() => openExternal(link.url)}>{I.external}<span>{t2('links.open')}</span></button>
                <button className="btn" onClick={() => void navigator.clipboard.writeText(link.url).then(() => toast(t('links.copied'), false, 'success'), fail)}>{I.link}<span>{t2('links.copy')}</span></button>
                <button className="btn ghost" onClick={() => void linksRefresh(conn, [link._id]).then(() => toast(t('links.refreshing'), false, 'success'), fail)}><span>{t2('links.refresh')}</span></button>
              </div>
            </div>
          ) : null}
          {file ? (
            <div className="lk-detail">
              <div className="lk-detail-head"><span className="lk-badge file"><FileTile name={file.name} type={file.type} /></span><b>{file.name}</b></div>
              {picture ? <img className="lk-preview" src={picture} alt="" /> : null}
              <p>{fileLabel(file)} · {fileSize(file.size)} · {stamp(file.createdAt)}</p>
              <div className="lk-actions">
                <button className="btn pri" onClick={onPreview}>{I.enter}<span>{t2('links.preview')}</span></button>
                {onSplit ? <button className="btn" onClick={onSplit}>{I.split}<span>{t2('shell.split.open')}</span></button> : null}
                <button className="btn" onClick={() => openInApp(file)}>{I.external}<span>{t2('files.openApp')}</span></button>
                <button className="btn" onClick={() => saveFile(file)}>{I.download}<span>{t2('files.download')}</span></button>
              </div>
            </div>
          ) : null}
          <MetaEditor key={`meta:${open.kind}:${open.id}`} kind={open.kind} itemId={open.id} meta={meta} allTags={allTags} conn={conn} onFind={onFind} />
          <Comments key={`${open.kind}:${open.id}`} kind={open.kind} itemId={open.id} list={comments} conn={conn} />
        </div>
        <footer>
          <button className="btn ghost danger" onClick={onDelete}>{I.trash}<span>{t2('links.delete')}</span></button>
        </footer>
      </aside>
    </div>
  );
}

/**
 * A note open over the page: the Documents editor on the left, on a backdrop in its folder's colour, and the note's comments
 * on the right. Comments belong to the resource, the same as on a link or a file, never to the document.
 */
function NoteSheet({ note, source, home, comments, meta, allTags, onFind, conn, live, onClose, onSplit, onDelete, onCopy }: {
  note: ResourceNote; source: ReturnType<typeof noteSource>; home: LinkFolder; comments: ResourceComment[]; meta?: ResourceMeta; allTags: string[]; onFind: (tag: string) => void; conn: AgentConn; live: boolean; onClose: () => void; onSplit?: () => void; onDelete: () => void; onCopy: (draft: { title: string; content: string }) => void;
}): ReactElement {
  const t2 = useT(), nameOf = useFolderName(), root = useRef<HTMLDivElement>(null);
  const DocumentSheet = documentsModule.use()?.DocumentSheet;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const liveRef = useRef(live);
  liveRef.current = live;
  useEffect(() => {
    if (live) root.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (!liveRef.current) return;
      if (e.key !== 'Escape' || e.defaultPrevented || (e.target instanceof Element && e.target.closest('.docs-menu,.docs-slash,.docs-bubble,[role="menu"]'))) return;
      e.stopPropagation();
      closeRef.current();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [live]);
  const crumbs = (title: ReactNode) => (
    <span className="vt crumbs docs-crumbs">
      <button className="crumb" onClick={onClose}>{t2('links.place')}</button>
      <span className="crumb-sep">{I.right}</span>
      <span className="lk-crumb-cur" style={tint(home.color)}><i className="lk-dot" />{nameOf(home)}</span>
      <span className="crumb-sep">{I.right}</span>
      <span className="docs-crumb-title">{title}</span>
    </span>
  );
  return (
    <div ref={root} className="lk-sheet-scrim" style={tint(home.color)} role="dialog" aria-modal="true" aria-label={note.title} tabIndex={-1}>
      <div className="lk-note-sheet">
        <div className="lk-sheet-doc">{DocumentSheet && <DocumentSheet source={source} id={note._id} crumbs={crumbs} onDelete={onDelete} onSaveCopy={onCopy} />}</div>
        <aside className="lk-sheet-side">
          <header>
            <span className="lk-panel-kind"><i className="lk-dot" />{t2('links.kind.note')}</span>
            {onSplit ? <button className="btn ghost icon" aria-label={t2('shell.split.open')} title={t2('shell.split.open')} onClick={onSplit}>{I.split}</button> : null}
            <button className="btn ghost icon" aria-label={t2('files.close')} onClick={onClose}>{I.x}</button>
          </header>
          <div className="lk-sheet-comments"><MetaEditor key={`meta:note:${note._id}`} kind="note" itemId={note._id} meta={meta} allTags={allTags} conn={conn} onFind={onFind} /><Comments key={`note:${note._id}`} kind="note" itemId={note._id} list={comments} conn={conn} /></div>
        </aside>
      </div>
    </div>
  );
}

export function LinksView(): ReactElement {
  const conn = useAgentConn(), links = useLinkLibrary(conn), saved = useLinkFolders(conn), t2 = useT(), nameOf = useFolderName();
  const files = useResourceFiles(conn), notes = useResourceNotes(conn), allComments = useResourceComments(conn), allMeta = useResourceMeta(conn);
  const uploads = useSyncExternalStore(subscribeUploads, getUploads);
  const ui = useUI(), paneLive = usePaneLive(), splitShown = useSplitShown();
  const liveRef = useRef(paneLive);
  liveRef.current = paneLive;
  const noteDocs = useMemo(() => (conn ? noteSource(conn) : null), [conn]);
  useEffect(() => {
    if (noteDocs && notes) noteDocs.feed(notes);
  }, [noteDocs, notes]);
  const folder = ui.resourceFolder;
  const setFolder = (next: string | null) => {
    if (paneLive) setUI({ resourceFolder: next });
  };
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [busy, setBusy] = useState(false);
  const rv = ui.resourceView;
  const open: Open | null = rv?.kind === 'note' ? { kind: 'note', id: rv.id } : rv?.kind === 'panel' ? { kind: rv.itemKind, id: rv.id } : null;
  const setOpen = (next: Open | null) => {
    if (paneLive) setUI({ resourceView: !next ? null : next.kind === 'note' ? { kind: 'note', id: next.id } : { kind: 'panel', itemKind: next.kind, id: next.id } });
  };
  const viewing = rv?.kind === 'file' ? rv.id : null;
  const setViewing = (id: string | null) => {
    if (paneLive) setUI({ resourceView: id ? { kind: 'file', id } : null });
  };
  const [asking, setAsking] = useState<Open | null>(null);
  const [over, setOver] = useState(false);
  const pick = useRef<HTMLInputElement>(null), paste = useRef<HTMLTextAreaElement>(null), depth = useRef(0);
  const folders = useMemo(() => mergeFolders(saved ?? []), [saved]);
  const items = useMemo(() => buildItems(links ?? [], files ?? [], notes ?? [], folders), [links, files, notes, folders]);
  const counts = useMemo(() => itemCounts(items), [items]);
  const current = folders.find((f) => f.key === folder) ?? null;
  const found = useMemo(() => extractUrls(text), [text]);
  const top = useDropTarget(() => undefined);
  const addRef = useRef<(raw: string) => void>(() => undefined);
  const byLink = useMemo(() => new Map<string, LinkRow>((links ?? []).map((l) => [l._id, l])), [links]);
  const byFile = useMemo(() => new Map<string, ResourceFile>((files ?? []).map((f) => [f._id, f])), [files]);
  const byNote = useMemo(() => new Map<string, ResourceNote>((notes ?? []).map((n) => [n._id, n])), [notes]);
  const commentsOf = useMemo(() => {
    const m = new Map<string, ResourceComment[]>();
    for (const c of [...(allComments ?? [])].sort((a, b) => a.createdAt - b.createdAt)) m.set(`${c.kind}:${c.itemId}`, [...(m.get(`${c.kind}:${c.itemId}`) ?? []), c]);
    return m;
  }, [allComments]);
  useEffect(() => {
    if (folder && saved && !current) setFolder(null);
  }, [folder, saved, current]);
  const metaOf = useMemo(() => new Map((allMeta ?? []).map((m) => [`${m.kind}:${m.itemId}`, m])), [allMeta]);
  const allTags = useMemo(() => {
    const n = new Map<string, number>();
    for (const m of allMeta ?? []) for (const tg of m.tags) n.set(tg, (n.get(tg) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tg]) => tg);
  }, [allMeta]);
  const findTag = (tag: string) => { setOpen(null); setQuery((q) => (q.trim() === tag ? '' : tag)); };
  const findable = useMemo(() => items.map((i) => ({ ...i, text: `${i.text} ${(metaOf.get(`${i.kind}:${i.id}`)?.tags ?? []).join(' ')}` })), [items, metaOf]);
  const shown = useMemo(() => searchItems(query.trim() ? findable : current ? findable.filter((i) => i.folder === current.key) : [], query), [findable, current, query]);
  const openItem = open ? items.find((i) => i.kind === open.kind && i.id === open.id) ?? null : null;
  useEffect(() => {
    if (open && links && files && notes && !openItem) setOpen(null);
  }, [open, openItem, links, files, notes]);
  const viewed = viewing ? byFile.get(viewing) ?? null : null;
  useEffect(() => {
    if (viewing && files && !viewed) setViewing(null);
  }, [viewing, viewed, files]);

  // A paste inside an open folder files into it; anywhere else the links file themselves.
  addRef.current = (raw: string) => {
    if (!conn || !raw.trim() || busy) return;
    setBusy(true);
    void linksAdd(conn, raw, current?.key)
      .then(({ added, duplicates }) => {
        setText('');
        toast(duplicates ? t('links.addedDup', { count: added, dup: duplicates }) : t('links.added', { count: added }), false, 'success');
      }, fail)
      .finally(() => setBusy(false));
  };
  useEffect(() => {
    const onPaste = (e: globalThis.ClipboardEvent) => {
      if (!liveRef.current) return;
      const el = document.activeElement as HTMLElement | null;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el?.isContentEditable) return;
      const pasted = e.clipboardData?.getData('text') ?? '';
      if (extractUrls(pasted).length) (e.preventDefault(), addRef.current(pasted));
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);
  const refreshed = useRef(false);
  useEffect(() => {
    if (!conn || !links || refreshed.current || !links.some((l) => !l.checked)) return;
    refreshed.current = true;
    void linksRefresh(conn).catch(() => undefined);
  }, [conn, links]);
  if (!conn) return <div className="fl lk" />;

  const other = folders.find((f) => f.key === 'other')!;
  const target = current?.key ?? 'other';
  const targetName = nameOf(current ?? other);
  const upload = (picked: File[], to = target) => picked.length && void uploadToResources(conn, picked, to);
  const moveIn = (kind: ItemKind, id: string, to: string) => void (kind === 'link' ? linksMove(conn, [id], to) : resourceMove(conn, kind, id, to)).catch(fail);
  const newNote = () => void noteCreate(conn, target).then((id) => setOpen({ kind: 'note', id }), fail);
  const copyNote = (from: string, draft: { title: string; content: string }) => void noteCreate(conn, items.find((i) => i.kind === 'note' && i.id === from)?.folder ?? target, { title: t('links.copyOf', { title: draft.title }), content: draft.content }).then((id) => setOpen({ kind: 'note', id }), fail);
  const onBoxPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (extractUrls(pasted).length && !text.trim()) (e.preventDefault(), setText(pasted));
  };
  const listing = !!current || !!query.trim();
  const firstRun = !!links && !!files && !!notes && !items.length;
  const makeFolder = (name: string | null) => {
    setMaking(false);
    if (name?.trim()) void linkFolderSave(conn, { name }).then((key) => setFolder(key), fail);
  };
  const busyUploads = uploads.filter((u) => u.state !== 'failed').length;
  const remove = (a: Open) => {
    setAsking(null);
    if (a.kind === 'link') void linksRemove(conn, [a.id]).catch(fail);
    else if (a.kind === 'file') void resourceFileRemove(conn, a.id).then(() => toast(t('links.deleted'), false, 'success'), fail);
    else void noteRemove(conn, a.id).then(() => toast(t('links.deleted'), false, 'success'), fail);
  };
  const askDelete = (a: Open) => (a.kind === 'link' ? remove(a) : setAsking(a));
  const common = (i: ResourceItem): Common => ({
    folders, conn, showFolder: !current || !!query.trim(), comments: commentsOf.get(`${i.kind}:${i.id}`)?.length ?? 0, meta: metaOf.get(`${i.kind}:${i.id}`), renaming: renaming === i.id, setRenaming,
    onComments: () => setOpen({ kind: i.kind, id: i.id }), onDelete: () => askDelete({ kind: i.kind, id: i.id }),
  });
  const shownFiles = shown.flatMap((i) => (i.kind === 'file' ? [byFile.get(i.id)].filter((f): f is ResourceFile => !!f) : []));
  const askName = asking ? items.find((i) => i.kind === asking.kind && i.id === asking.id)?.title ?? '' : '';

  return (
    <div
      className={`fl lk ${over ? 'over' : ''}`}
      onDragEnter={(e) => hasFiles(e) && (depth.current++, setOver(true))}
      onDragLeave={(e) => hasFiles(e) && (depth.current = Math.max(0, depth.current - 1), depth.current === 0 && setOver(false))}
      onDragOver={(e) => hasFiles(e) && (e.preventDefault(), (e.dataTransfer.dropEffect = 'copy'))}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        upload([...e.dataTransfer.files]);
      }}
    >
      <header className="lk-head">
        <div>
          <h1>{t2('links.place')}</h1>
          <p>{t2('links.subtitle')}</p>
        </div>
        <label className="fl-search">
          {I.search}
          <input value={query} placeholder={t2('links.search')} aria-label={t2('links.search')} spellCheck={false} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && query && (e.stopPropagation(), setQuery(''))} />
          {query ? <button className="lk-clear" aria-label={t2('links.clear')} onClick={() => setQuery('')}>{I.x}</button> : null}
        </label>
      </header>
      {allTags.length ? (
        <nav className="lk-tagbar" aria-label={t2('links.tags')}>
          {allTags.map((tg) => <button key={tg} type="button" className={`lk-tag ${query.trim() === tg ? 'on' : ''}`} aria-pressed={query.trim() === tg} onClick={() => findTag(tg)}>#{tg}</button>)}
        </nav>
      ) : null}

      <section className="lk-paste" aria-label={t2('links.paste')}>
        <div className="lk-paste-box">
          <span className="lk-paste-ic" aria-hidden="true">{I.link}</span>
          <textarea
            ref={paste}
            value={text}
            rows={found.length ? 3 : 2}
            placeholder={current ? t2('links.placeholderIn', { folder: nameOf(current) }) : t2('links.placeholder')}
            aria-label={t2('links.paste')}
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
            onPaste={onBoxPaste}
            onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && (e.preventDefault(), addRef.current(text))}
          />
        </div>
        {found.length ? (
          <ul className="lk-found" aria-label={t2('links.found', { count: found.length })}>
            {found.slice(0, 8).map((u) => {
              const dest = current ?? folders.find((f) => f.key === categorize(u))!;
              return (
                <li key={u} style={tint(dest.color)}>
                  <span className="lk-found-url" title={u}>{hostOf(u)}</span>
                  <span className="lk-found-to"><i className="lk-dot" />{nameOf(dest)}</span>
                </li>
              );
            })}
            {found.length > 8 ? <li className="more">+{found.length - 8}</li> : null}
          </ul>
        ) : null}
        <div className="lk-paste-row">
          <span>{found.length ? t2('links.found', { count: found.length }) : t2('links.pasteHint')}</span>
          {text ? <button className="btn ghost" onClick={() => setText('')}>{t2('links.clear')}</button> : null}
          <button className="btn pri" disabled={!found.length || busy} onClick={() => addRef.current(text)}>{I.plus}<span>{current ? t2('links.addTo', { folder: nameOf(current) }) : t2('links.add')}</span></button>
        </div>
      </section>

      <div className="lk-bar">
        {current && !query.trim() ? (
          <nav className="fl-crumbs lk-crumbs" aria-label={t2('links.folders')}>
            <button className={`crumb ${top.hot ? 'hot' : ''}`} onClick={() => setFolder(null)} {...top.props}>{t2('links.back')}</button>
            <span className="crumb-sep">{I.right}</span>
            <span className="lk-crumb-cur" style={tint(current.color)}><i className="lk-dot" />{nameOf(current)}</span>
          </nav>
        ) : null}
        <span className="sp" />
        <button className="btn" onClick={() => paste.current?.focus()} title={t2('links.addLinkHint')}>{I.link}<span>{t2('links.addLink')}</span></button>
        <button className="btn" onClick={() => pick.current?.click()} title={t2('links.uploadTo', { folder: targetName })}><UploadGlyph /><span>{t2('links.upload')}</span></button>
        <button className="btn" onClick={newNote} title={t2('links.newNoteIn', { folder: targetName })}><NoteGlyph /><span>{t2('links.newNote')}</span></button>
        <input ref={pick} type="file" multiple hidden onChange={(e) => (upload([...(e.target.files ?? [])]), (e.target.value = ''))} />
      </div>

      {uploads.length ? (
        <ul className="fl-ups lk-ups">
          {busyUploads ? <li className="fl-busy" role="status">{t2('files.uploading', { done: uploads.length - busyUploads, count: uploads.length })}</li> : null}
          {uploads.filter((u) => u.state === 'failed').map((u) => (
            <li key={u.id} className="failed">
              <span className="fl-up-name">{u.name}</span>
              <span className="fl-up-state">{u.error}</span>
              <button className="btn ghost icon" aria-label={t2('files.close')} onClick={() => dismissUpload(u.id)}>{I.x}</button>
            </li>
          ))}
        </ul>
      ) : null}

      {!listing ? (
        <section className="lk-sec" aria-label={t2('links.folders')}>
          <header>
            <h2>{t2('links.folders')} <span>{items.length}</span></h2>
            <button className="btn ghost" onClick={() => setMaking(true)}>{I.plus}<span>{t2('links.newFolder')}</span></button>
          </header>
          <div className="lk-folders">
            {folders.map((f) => (
              <FolderCard
                key={f.key}
                folder={f}
                count={counts.get(f.key) ?? 0}
                conn={conn}
                onMoveIn={moveIn}
                onFiles={upload}
                renaming={renaming === f.key}
                setRenaming={setRenaming}
                onOpen={() => setFolder(f.key)}
                onDelete={() => void linkFolderRemove(conn, f.key).then(() => toast(t('links.folderDeleted', { name: nameOf(f) }), false, 'success'), fail)}
              />
            ))}
            {making ? <NewFolder onDone={makeFolder} /> : null}
          </div>
          {firstRun ? <p className="fl-hint">{t2('links.empty')}</p> : null}
        </section>
      ) : (
        <section className="lk-sec" aria-label={t2('links.links')}>
          <header>
            <h2>{current && !query.trim() ? nameOf(current) : t2('links.results')} <span>{shown.length}</span></h2>
          </header>
          {shown.length ? (
            <div className="lk-list">
              {shown.map((i) => {
                const c = common(i), link = byLink.get(i.id), file = byFile.get(i.id), note = byNote.get(i.id);
                if (i.kind === 'link' && link) return <LinkCard key={`l${i.id}`} item={i} link={link} {...c} />;
                if (i.kind === 'file' && file) return <FileCard key={`f${i.id}`} item={i} file={file} {...c} onPreview={() => setViewing(file._id)} onSplit={() => openInSplit({ kind: 'resources' }, { resourceFolder: folder, resourceView: { kind: 'file', id: file._id } })} />;
                if (i.kind === 'note' && note) return <NoteCard key={`n${i.id}`} item={i} note={note} {...c} onOpen={() => setOpen({ kind: 'note', id: note._id })} onSplit={() => openInSplit({ kind: 'resources' }, { resourceFolder: folder, resourceView: { kind: 'note', id: note._id } })} />;
                return null;
              })}
            </div>
          ) : (
            <div className="fl-empty">
              <b>{query.trim() ? t2('links.noMatch') : t2('links.emptyFolder')}</b>
              {query.trim() ? null : <span>{t2('links.emptyFolderHint')}</span>}
            </div>
          )}
        </section>
      )}

      {over ? <div className="fl-drop" aria-hidden="true"><b>{t2('links.dropTo', { folder: targetName })}</b></div> : null}
      {open && openItem && open.kind === 'note' && byNote.get(open.id) && noteDocs ? (
        <NoteSheet
          note={byNote.get(open.id)!}
          source={noteDocs}
          home={folders.find((f) => f.key === openItem.folder) ?? other}
          comments={commentsOf.get(`note:${open.id}`) ?? []}
          meta={metaOf.get(`note:${open.id}`)}
          allTags={allTags}
          onFind={findTag}
          conn={conn}
          live={paneLive}
          onClose={() => setOpen(null)}
          onSplit={!splitShown ? () => openInSplit({ kind: 'resources' }, { resourceFolder: folder, resourceView: null }) : undefined}
          onDelete={() => askDelete(open)}
          onCopy={(draft) => copyNote(open.id, draft)}
        />
      ) : null}
      {open && openItem && open.kind !== 'note' ? (
        <Panel
          open={open}
          item={openItem}
          link={byLink.get(open.id)}
          file={byFile.get(open.id)}
          home={folders.find((f) => f.key === openItem.folder) ?? other}
          comments={commentsOf.get(`${open.kind}:${open.id}`) ?? []}
          meta={metaOf.get(`${open.kind}:${open.id}`)}
          allTags={allTags}
          onFind={findTag}
          conn={conn}
          live={paneLive}
          onClose={() => setOpen(null)}
          onPreview={() => setViewing(open.id)}
          onSplit={open.kind === 'file' ? () => openInSplit({ kind: 'resources' }, { resourceFolder: folder, resourceView: { kind: 'file', id: open.id } }) : undefined}
          onDelete={() => askDelete(open)}
        />
      ) : null}
      {viewed ? <FileViewer file={viewed} files={shownFiles.some((f) => f._id === viewed._id) ? shownFiles : [viewed]} onOpen={setViewing} onClose={() => setViewing(null)} onSplit={() => openInSplit({ kind: 'resources' }, { resourceFolder: folder, resourceView: null })} /> : null}
      {asking ? <ConfirmDisconnect verb="delete" name={askName} text={asking.kind === 'file' ? t2('links.deleteFileText') : t2('links.deleteNoteText')} onCancel={() => setAsking(null)} onConfirm={() => remove(asking)} /> : null}
    </div>
  );
}
