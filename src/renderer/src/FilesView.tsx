// The Tasks page's Files tab: folders and files kept beside your tasks, upload by button or drop, and a viewer (FileViewer).
// What counts as a file, how they're searched and ordered, and the limits are in src/shared/fileLibrary.ts; Convex keeps them
// (convex/library.ts). In a project's tab the grid shows that project's files and new uploads join it.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type ReactElement, type ReactNode } from 'react';
import { fileFolderCreate, fileFolderRemove, fileFolderRename, fileMove, fileRemove, fileRename, useFileLibrary, type AgentConn, type LibraryFileRow, type LibraryFolderRow } from '../../shared/agentClient';
import { cleanFileName, cleanFolderName, folderCounts, inScope, searchFiles, sortFiles, viewerKind, type FileOrder } from '../../shared/fileLibrary';
import { overviewTab } from '../../shared/tasksModel';
import { fileLabel, fileSize } from '../../shared/uploads';
import { t } from '../../shared/i18n';
import { useT } from '../../shared/i18n/react';
import { FileTile } from './attachFiles';
import { errorText, useAgentConn, useModel } from './data';
import { dismissUpload, getUploads, subscribeUploads, uploadFiles } from './fileUploads';
import { FileViewer, openInApp, saveFile } from './FileViewer';
import { I } from './icons';
import { ConfirmDisconnect } from './layers/SettingsIntegrations';
import { ProfileFace } from './ProfileFace';
import { openInSplit } from './splitActions';
import { setUI, toast, useUI } from './store';
import './FilesView.css';

const ORDERS: FileOrder[] = ['newest', 'oldest', 'name', 'size'];
/** What a file card carries while it is dragged to a folder; files from outside the app carry 'Files' instead. */
export const DRAG = 'application/x-yoji-file';
const carrying = (e: DragEvent): boolean => [...e.dataTransfer.types].includes(DRAG);

/** Makes an element a place a dragged file card can be dropped; `hot` says one is over it. */
export function useDropTarget(onFile: (id: string) => void): { hot: boolean; props: { onDragEnter: (e: DragEvent) => void; onDragOver: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void; onDrop: (e: DragEvent) => void } } {
  const [hot, setHot] = useState(false);
  return {
    hot,
    props: {
      onDragEnter: (e) => carrying(e) && (e.preventDefault(), setHot(true)),
      onDragOver: (e) => carrying(e) && (e.preventDefault(), (e.dataTransfer.dropEffect = 'move')),
      onDragLeave: (e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setHot(false),
      onDrop: (e) => {
        if (!carrying(e)) return;
        e.preventDefault();
        setHot(false);
        const id = e.dataTransfer.getData(DRAG);
        if (id) onFile(id);
      },
    },
  };
}
const fail = (e: unknown) => toast(errorText(e), false, 'error');
const when = (ms: number) => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(ms);

export function FolderGlyph(): ReactElement {
  return (
    <svg className="fl-folder-ic" viewBox="0 0 64 52" aria-hidden="true">
      <path d="M4 10a6 6 0 0 1 6-6h14l6 7h24a6 6 0 0 1 6 6v27a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6z" fill="currentColor" opacity=".55" />
      <path d="M4 18a6 6 0 0 1 6-6h44a6 6 0 0 1 6 6v24a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6z" fill="currentColor" />
    </svg>
  );
}

/** One line of a ⋮ menu. `group` puts a heading above the first item of that group, `sep` a rule above the item, and `dot` a colour dot where the icon goes. */
export interface MenuItem { key: string; label: string; icon?: ReactElement; danger?: boolean; group?: string; sep?: boolean; dot?: string; run: () => void }

/** A ⋮ button and the small menu it opens, closed by Esc, a click elsewhere or choosing an item. */
export function MoreMenu({ label, items, extra, className }: { label: string; items: MenuItem[]; extra?: ReactNode; className?: string }): ReactElement {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  // Keep the menu on screen: flip it above the button when there is no room below it.
  useLayoutEffect(() => {
    const el = menu.current;
    if (!at || !el) return;
    const r = el.getBoundingClientRect();
    if (r.bottom > window.innerHeight - 8) el.style.top = `${Math.max(8, at.y - 32 - r.height)}px`;
  }, [at]);
  useEffect(() => {
    if (!at) return;
    const away = (e: PointerEvent) => !menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node) && setAt(null);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), setAt(null), button.current?.focus());
    const close = () => setAt(null);
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    menu.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [at]);
  return (
    <>
      <button
        ref={button}
        className={`fl-more ${className ?? ''} ${at ? 'on' : ''}`}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: Math.min(r.right, window.innerWidth - 8), y: r.bottom + 4 });
        }}
      >
        {I.dots}
      </button>
      {at ? (
        <div
          ref={menu}
          className="pop fl-menu"
          role="menu"
          style={{ right: window.innerWidth - at.x, top: at.y }}
          onKeyDown={(e) => {
            const all = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])], i = all.indexOf(document.activeElement as HTMLButtonElement);
            if (e.key === 'ArrowDown') (e.preventDefault(), all[(i + 1) % all.length]?.focus());
            else if (e.key === 'ArrowUp') (e.preventDefault(), all[(i - 1 + all.length) % all.length]?.focus());
          }}
        >
          {items.map((it, i) => (
            <Fragment key={it.key}>
              {it.group && it.group !== items[i - 1]?.group ? <div className="fl-menu-h" role="presentation">{it.group}</div> : it.sep ? <div className="fl-menu-sep" role="separator" /> : null}
              <button role="menuitem" className={it.danger ? 'danger' : ''} onClick={(e) => (e.stopPropagation(), setAt(null), it.run())}>
                {it.dot ? <i className="fl-menu-dot" style={{ background: it.dot }} /> : it.icon}<span>{it.label}</span>
              </button>
            </Fragment>
          ))}
          {extra}
        </div>
      ) : null}
    </>
  );
}

/** A name that turns into a field when renamed: Enter saves, Esc or a click away leaves it as it was. */
export function NameField({ value, label, onSave, onCancel }: { value: string; label: string; onSave: (v: string) => void; onCancel: () => void }): ReactElement {
  const [text, setText] = useState(value), done = useRef(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.focus();
    el?.setSelectionRange(0, value.includes('.') ? value.lastIndexOf('.') : value.length);
  }, [value]);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save && text.trim() && text.trim() !== value) onSave(text);
    else onCancel();
  };
  return (
    <input
      ref={ref}
      className="fl-name-in"
      value={text}
      aria-label={label}
      spellCheck={false}
      maxLength={180}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') (e.preventDefault(), finish(true));
        else if (e.key === 'Escape') (e.preventDefault(), finish(false));
      }}
    />
  );
}

function FileCard({ file, conn, folders, inFolder, uploader, renaming, setRenaming, onOpen, onSplit, onDelete }: {
  file: LibraryFileRow; conn: AgentConn; folders: LibraryFolderRow[]; inFolder: boolean; uploader: ReactElement;
  renaming: boolean; setRenaming: (id: string | null) => void; onOpen: () => void; onSplit: () => void; onDelete: () => void;
}): ReactElement {
  const t2 = useT();
  const [dragging, setDragging] = useState(false);
  const picture = viewerKind(file) === 'image' && file.url ? file.url : null;
  const items: MenuItem[] = [
    { key: 'open', label: t2('files.open'), icon: I.enter, run: onOpen },
    { key: 'split', label: t2('shell.split.open'), icon: I.split, run: onSplit },
    { key: 'app', label: t2('files.openApp'), icon: I.external, run: () => openInApp(file) },
    { key: 'dl', label: t2('files.download'), icon: I.download, run: () => saveFile(file) },
    { key: 'rename', label: t2('files.rename'), icon: I.pencil, run: () => setRenaming(file._id) },
    ...folders.filter((f) => f._id !== file.folderId).map((f) => ({ key: `to-${f._id}`, label: t2('files.moveTo') + ' · ' + f.name, icon: I.right, run: () => void fileMove(conn, [file._id], f._id).catch(fail) })),
    ...(inFolder ? [{ key: 'out', label: t2('files.moveOut'), icon: I.left, run: () => void fileMove(conn, [file._id], null).catch(fail) }] : []),
    { key: 'del', label: t2('files.delete'), icon: I.trash, danger: true, run: onDelete },
  ];
  return (
    <div
      className={`fl-card ${dragging ? 'dragging' : ''}`}
      data-file={file._id}
      role="group"
      aria-label={file.name}
      draggable={!renaming}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG, file._id);
        e.dataTransfer.effectAllowed = 'move';
        setDragging(true);
      }}
      onDragEnd={() => setDragging(false)}
    >
      <button className="fl-main" onClick={onOpen} aria-label={t2('files.open') + ' ' + file.name}>
        <span className="fl-thumb">{picture ? <img src={picture} alt="" loading="lazy" draggable={false} /> : <FileTile name={file.name} type={file.type} />}</span>
        <span className="fl-meta">
          {renaming ? (
            <NameField value={file.name} label={t2('files.fileName')} onCancel={() => setRenaming(null)} onSave={(v) => (setRenaming(null), void fileRename(conn, file._id, cleanFileName(v)).catch(fail))} />
          ) : (
            <b title={file.name}>{file.name}</b>
          )}
          <span>{fileLabel(file)} · {fileSize(file.size)}</span>
        </span>
      </button>
      <MoreMenu label={t2('files.more', { name: file.name })} items={items} />
      <div className="fl-foot">
        {uploader}
        <time dateTime={new Date(file.createdAt).toISOString()}>{when(file.createdAt)}</time>
      </div>
    </div>
  );
}

function FolderCard({ folder, count, conn, onOpen, onDelete, renaming, setRenaming }: {
  folder: LibraryFolderRow; count: number; conn: AgentConn; onOpen: () => void; onDelete: () => void; renaming: boolean; setRenaming: (id: string | null) => void;
}): ReactElement {
  const t2 = useT();
  const drop = useDropTarget((id) => void fileMove(conn, [id], folder._id).catch(fail));
  return (
    <div className={`fl-folder ${drop.hot ? 'hot' : ''}`} {...drop.props}>
      <button className="fl-folder-main" onClick={onOpen} aria-label={`${folder.name}, ${t2('files.folderCount', { count })}`} title={t2('files.folderCount', { count })}>
        <FolderGlyph />
        {renaming ? <NameField value={folder.name} label={t2('files.folderName')} onCancel={() => setRenaming(null)} onSave={(v) => (setRenaming(null), void fileFolderRename(conn, folder._id, cleanFolderName(v)).catch(fail))} /> : <span className="fl-folder-name">{folder.name}</span>}
        <span className="fl-folder-n">{count}</span>
      </button>
      <MoreMenu
        label={t2('files.folderMore', { name: folder.name })}
        items={[
          { key: 'open', label: t2('files.open'), icon: I.enter, run: onOpen },
          { key: 'rename', label: t2('files.renameFolder'), icon: I.pencil, run: () => setRenaming(folder._id) },
          { key: 'del', label: t2('files.deleteFolder'), icon: I.trash, danger: true, run: onDelete },
        ]}
      />
    </div>
  );
}

/** A new folder's name field, in the folders row. */
function NewFolder({ onDone }: { onDone: (name: string | null) => void }): ReactElement {
  const t2 = useT();
  return (
    <div className="fl-folder new">
      <div className="fl-folder-main">
        <FolderGlyph />
        <NameField value="" label={t2('files.folderName')} onCancel={() => onDone(null)} onSave={onDone} />
      </div>
    </div>
  );
}

export function FilesView(): ReactElement {
  const conn = useAgentConn(), lib = useFileLibrary(conn), t2 = useT(), ui = useUI(), m = useModel();
  const top = useDropTarget((id) => conn && void fileMove(conn, [id], null).catch(fail));
  const uploads = useSyncExternalStore(subscribeUploads, getUploads);
  const [folder, setFolder] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState<FileOrder>('newest');
  const [over, setOver] = useState(false);
  const [making, setMaking] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ kind: 'file'; file: LibraryFileRow } | { kind: 'folder'; folder: LibraryFolderRow } | null>(null);
  const pick = useRef<HTMLInputElement>(null), depth = useRef(0);
  const projectId = ui.project || overviewTab(m, ui) || null;
  const folders = lib?.folders ?? [], all = lib?.files ?? [];
  const current = folders.find((f) => f._id === folder) ?? null;
  useEffect(() => {
    if (folder && lib && !current) setFolder(null);
  }, [folder, lib, current]);
  const shown = useMemo(() => {
    const scoped = query.trim() ? all.filter((f) => projectId === null || f.projectId === projectId) : inScope(all, { folderId: folder, projectId });
    return sortFiles(searchFiles(scoped, query), order);
  }, [all, folder, projectId, query, order]);
  const counts = useMemo(() => folderCounts(all, projectId), [all, projectId]);
  const total = all.filter((f) => projectId === null || f.projectId === projectId).length;
  const opened = ui.fileOpen ? all.find((f) => f._id === ui.fileOpen) ?? null : null;
  useEffect(() => {
    if (ui.fileOpen && lib && !opened) setUI({ fileOpen: null });
  }, [ui.fileOpen, lib, opened]);
  if (!conn) return <div className="fl" />;
  const send = (files: File[]) => files.length && void uploadFiles(conn, files, { folderId: folder, projectId });
  const hasFiles = (e: DragEvent) => [...e.dataTransfer.types].includes('Files');
  const face = <span className="fl-who"><ProfileFace className="fl-face" /><span>{ui.profile.name.trim() || t2('files.you')}</span></span>;
  const busy = uploads.filter((u) => u.state !== 'failed').length;
  return (
    <div
      className={`fl ${over ? 'over' : ''}`}
      onDragEnter={(e) => hasFiles(e) && (depth.current++, setOver(true))}
      onDragLeave={(e) => hasFiles(e) && (depth.current = Math.max(0, depth.current - 1), depth.current === 0 && setOver(false))}
      onDragOver={(e) => hasFiles(e) && (e.preventDefault(), (e.dataTransfer.dropEffect = 'copy'))}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        send([...e.dataTransfer.files]);
      }}
    >
      <div className="fl-tools">
        {current ? (
          <nav className="fl-crumbs" aria-label={t2('files.folders')}>
            <button className={`crumb ${top.hot ? 'hot' : ''}`} onClick={() => (setFolder(null), setQuery(''))} {...top.props}>{t2('files.back')}</button>
            <span className="crumb-sep">{I.right}</span>
            <span className="crumb-cur">{current.name}</span>
          </nav>
        ) : null}
        <span className="sp" />
        <label className="fl-search">
          {I.search}
          <input value={query} placeholder={t2('files.search')} aria-label={t2('files.search')} spellCheck={false} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && query && (e.stopPropagation(), setQuery(''))} />
        </label>
        <select className="fl-sort" value={order} aria-label={t2('files.sort')} onChange={(e) => setOrder(e.target.value as FileOrder)}>
          {ORDERS.map((o) => <option key={o} value={o}>{t2(`files.sort.${o}`)}</option>)}
        </select>
        <button className="btn pri" onClick={() => pick.current?.click()}>{I.plus}<span>{t2('files.upload')}</span></button>
        <input ref={pick} type="file" multiple hidden onChange={(e) => (send([...(e.target.files ?? [])]), (e.target.value = ''))} />
      </div>

      {!current && !query.trim() ? (
        <section className="fl-sec" aria-label={t2('files.folders')}>
          <header>
            <h2>{t2('files.folders')} <span>{folders.length}</span></h2>
            <button className="btn ghost icon" aria-label={t2('files.newFolder')} title={t2('files.newFolder')} onClick={() => setMaking(true)}>{I.plus}</button>
          </header>
          {folders.length || making ? (
            <div className="fl-folders">
              {folders.map((f) => (
                <FolderCard key={f._id} folder={f} count={counts.get(f._id) ?? 0} conn={conn} renaming={renaming === f._id} setRenaming={setRenaming} onOpen={() => setFolder(f._id)} onDelete={() => setAsking({ kind: 'folder', folder: f })} />
              ))}
              {making ? <NewFolder onDone={(name) => (setMaking(false), name?.trim() && void fileFolderCreate(conn, cleanFolderName(name)).catch(fail))} /> : null}
            </div>
          ) : (
            <p className="fl-hint">{t2('files.newFolder')}</p>
          )}
        </section>
      ) : null}

      <section className="fl-sec" aria-label={t2('files.files')}>
        <header>
          <h2>{t2('files.files')} <span>{shown.length}</span></h2>
          {busy ? <span className="fl-busy" role="status">{t2('files.uploading', { done: uploads.length - busy, count: uploads.length })}</span> : null}
          <button className="btn ghost icon" aria-label={t2('files.upload')} title={t2('files.upload')} onClick={() => pick.current?.click()}>{I.plus}</button>
        </header>
        {uploads.length ? (
          <ul className="fl-ups">
            {uploads.map((u) => (
              <li key={u.id} className={u.state}>
                <span className="fl-up-name">{u.name}</span>
                <span className="fl-up-state">{u.state === 'failed' ? u.error : t2('files.loading')}</span>
                {u.state === 'failed' ? <button className="btn ghost icon" aria-label={t2('files.close')} onClick={() => dismissUpload(u.id)}>{I.x}</button> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {!lib ? (
          <p className="fl-empty">{t2('files.loading')}</p>
        ) : shown.length ? (
          <div className="fl-grid">
            {shown.map((f) => (
              <FileCard
                key={f._id}
                file={f}
                conn={conn}
                folders={folders}
                inFolder={!!f.folderId}
                uploader={face}
                renaming={renaming === f._id}
                setRenaming={setRenaming}
                onOpen={() => setUI({ fileOpen: f._id })}
                onSplit={() => openInSplit(ui.project ? { kind: 'project', id: ui.project } : { kind: 'tasks' }, { filesTab: true, fileOpen: f._id })}
                onDelete={() => setAsking({ kind: 'file', file: f })}
              />
            ))}
          </div>
        ) : (
          <div className="fl-empty">
            <b>{query.trim() ? t2('files.noMatch') : current ? t2('files.emptyFolder') : t2('files.empty')}</b>
            {query.trim() ? null : <span>{t2('files.emptyHint')}</span>}
            {total === 0 && !query.trim() ? <button className="btn pri" onClick={() => pick.current?.click()}>{I.plus}<span>{t2('files.upload')}</span></button> : null}
          </div>
        )}
      </section>

      {over ? <div className="fl-drop" aria-hidden="true"><b>{t2('files.drop')}</b></div> : null}
      {opened ? <FileViewer file={opened} files={shown.length && shown.some((f) => f._id === opened._id) ? shown : [opened]} onOpen={(id) => setUI({ fileOpen: id })} onClose={() => setUI({ fileOpen: null })} onSplit={() => openInSplit(ui.project ? { kind: 'project', id: ui.project } : { kind: 'tasks' }, { filesTab: true, fileOpen: null })} /> : null}
      {asking ? (
        <ConfirmDisconnect
          verb="delete"
          name={asking.kind === 'file' ? asking.file.name : asking.folder.name}
          text={asking.kind === 'file' ? t2('files.deleteText') : t2('files.deleteFolderText')}
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            const a = asking;
            setAsking(null);
            if (a.kind === 'file') void fileRemove(conn, [a.file._id]).then(() => toast(t('files.deleted', { name: a.file.name }), false, 'success'), fail);
            else void fileFolderRemove(conn, a.folder._id).then(() => (folder === a.folder._id && setFolder(null)), fail);
          }}
        />
      ) : null}
    </div>
  );
}
