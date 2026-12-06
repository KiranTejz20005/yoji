// The Files tab's viewer: a file full-window, with its neighbours a key away. Pictures, video and audio are the page's
// own elements; a PDF is drawn page by page with pdf.js as the page scrolls into view; a text file is read whole (up to
// TEXT_VIEW_MAX). Anything else (Word, Excel, Keynote…) says so and offers Open and Download. No iframes: the page may
// only load its own deployment (csp.ts).
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { LibraryFileRow } from '../../shared/agentClient';
import { neighbour, TEXT_VIEW_MAX, viewerKind } from '../../shared/fileLibrary';
import { fileLabel, fileSize } from '../../shared/uploads';
import { t } from '../../shared/i18n';
import { useT } from '../../shared/i18n/react';
import { FileTile, openFile } from './attachFiles';
import { downloadFile } from './download';
import { I } from './icons';
import { bridge } from './platform';
import { useSplitShown } from './splitActions';
import { toast, usePaneLive } from './store';
import { CONTEXT_TEXT_MAX } from '../../shared/agent';
import { askAboutText } from './agentAsk';

type Loaded<T> = { state: 'loading' } | { state: 'ready'; value: T } | { state: 'failed' };
const loading = { state: 'loading' } as const;

/** The bytes behind a file link: the page's own fetch (its deployment is allowed), else the main process for an https link. */
async function bytesOf(url: string): Promise<ArrayBuffer> {
  try {
    const res = await fetch(url);
    if (res.ok) return await res.arrayBuffer();
  } catch { /* fall through to main */ }
  const viaMain = await bridge.readPdf(url);
  if (!viaMain) throw new Error('unreadable');
  return viaMain;
}

/** The words of a PDF's first pages, stopping once there are more than an agent turn reads. Empty for scanned pictures. */
async function pdfWords(url: string): Promise<string> {
  const [pdfjs, worker, bytes] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url'), bytesOf(url)]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useWasm: false });
  const pdf = await task.promise;
  try {
    let out = '';
    for (let n = 1; n <= Math.min(pdf.numPages, 80) && out.length <= CONTEXT_TEXT_MAX; n++) {
      const content = await (await pdf.getPage(n)).getTextContent();
      out += `${content.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : ' ') : '')).join('')}\n\n`;
    }
    return out;
  } finally {
    void task.destroy();
  }
}

/** Asks the agent about a PDF or text file: reads its words here, then hands them over (agentAsk.ts). */
async function askAboutFile(file: ViewerFile, kind: 'pdf' | 'text'): Promise<void> {
  if (!file.url) return;
  try {
    const words = kind === 'pdf' ? await pdfWords(file.url) : file.size > TEXT_VIEW_MAX ? '' : await fetch(file.url).then((r) => (r.ok ? r.text() : ''));
    if (kind === 'pdf' && !words.trim()) return void toast(t('content.ask.pdfFailed'), false, 'info');
    askAboutText('file', file.name, words, 'summarize', file._id);
  } catch {
    toast(t(kind === 'pdf' ? 'content.ask.pdfFailed' : 'files.previewFailed'), false, 'error');
  }
}

/** A PDF's pages, each drawn when it nears the screen, at the width of the column. */
function PdfPages({ url }: { url: string }): ReactElement {
  const [doc, setDoc] = useState<Loaded<PDFDocumentProxy>>(loading);
  const t2 = useT();
  useEffect(() => {
    let dead = false, task: { destroy: () => Promise<void> } | null = null;
    setDoc(loading);
    void (async () => {
      try {
        const [pdfjs, worker, bytes] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url'), bytesOf(url)]);
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(bytes), useWasm: false });
        task = loadingTask;
        const pdf = await loadingTask.promise;
        if (!dead) setDoc({ state: 'ready', value: pdf });
      } catch {
        if (!dead) setDoc({ state: 'failed' });
      }
    })();
    return () => {
      dead = true;
      void task?.destroy();
    };
  }, [url]);
  if (doc.state === 'loading') return <p className="fv-note">{t2('files.loading')}</p>;
  if (doc.state === 'failed') return <p className="fv-note">{t2('files.previewFailed')}</p>;
  return <div className="fv-pdf">{Array.from({ length: doc.value.numPages }, (_, i) => <PdfPage key={i} doc={doc.value} n={i + 1} count={doc.value.numPages} />)}</div>;
}

function PdfPage({ doc, n, count }: { doc: PDFDocumentProxy; n: number; count: number }): ReactElement {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [ratio, setRatio] = useState(1.3);
  const [near, setNear] = useState(n === 1);
  useEffect(() => {
    const el = box.current;
    if (!el || near) return;
    const seen = new IntersectionObserver((hits) => hits.some((h) => h.isIntersecting) && setNear(true), { rootMargin: '600px 0px' });
    seen.observe(el);
    return () => seen.disconnect();
  }, [near]);
  useEffect(() => {
    if (!near) return;
    let task: { cancel: () => void } | null = null, dead = false;
    void (async () => {
      try {
        const page = await doc.getPage(n);
        const width = box.current?.clientWidth || 800, base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: (width / base.width) * Math.min(window.devicePixelRatio || 1, 2) });
        if (dead || !canvas.current) return;
        setRatio(base.height / base.width);
        canvas.current.width = Math.ceil(viewport.width);
        canvas.current.height = Math.ceil(viewport.height);
        const render = page.render({ canvas: canvas.current, viewport, background: '#FFFFFF' });
        task = render;
        await render.promise;
      } catch { /* cancelled or unreadable page: its box stays blank */ }
    })();
    return () => {
      dead = true;
      task?.cancel();
    };
  }, [doc, n, near]);
  return (
    <div ref={box} className="fv-page" style={{ aspectRatio: `1 / ${ratio}` }} aria-label={t('files.page', { n, count })} role="img">
      <canvas ref={canvas} />
    </div>
  );
}

/** A text file's words, or why they aren't shown. */
function TextBody({ file }: { file: Pick<LibraryFileRow, 'name' | 'type' | 'size' | 'url'> }): ReactElement {
  const [text, setText] = useState<Loaded<string>>(loading);
  const t2 = useT();
  const url = file.url;
  useEffect(() => {
    let dead = false;
    setText(loading);
    if (!url) return setText({ state: 'failed' });
    void fetch(url).then((r) => (r.ok ? r.text() : Promise.reject(new Error('bad')))).then(
      (value) => !dead && setText({ state: 'ready', value }),
      () => !dead && setText({ state: 'failed' }),
    );
    return () => {
      dead = true;
    };
  }, [url]);
  if (file.size > TEXT_VIEW_MAX) return <p className="fv-note">{t2('files.tooBig')}</p>;
  if (text.state === 'loading') return <p className="fv-note">{t2('files.loading')}</p>;
  if (text.state === 'failed') return <p className="fv-note">{t2('files.previewFailed')}</p>;
  return <pre className="fv-text" tabIndex={0}>{text.value}</pre>;
}

/** Saves a file through the Mac's save flow, saying so in a toast when it fails. */
export const saveFile = (f: Pick<LibraryFileRow, 'name' | 'url'>): void => {
  if (!f.url) return toast(t('files.downloadFailed', { name: f.name, error: t('files.previewFailed') }), false, 'error');
  const url = f.url;
  void downloadFile(f.name, async () => url);
};

/** Opens a file in the Mac's app for its kind. */
export const openInApp = (f: Pick<LibraryFileRow, 'name' | 'url'>): void => {
  if (!f.url) return;
  void openFile(f.name, f.url).then((failed) => failed && toast(t('files.openFailed', { name: f.name, error: failed }), false, 'error'));
};

/** The viewer over the Files tab. `files` is the list it was opened from, which the arrow keys step through. */
/** What the viewer needs of a file: the Files tab's rows and the Resources page's both fit. */
export type ViewerFile = Pick<LibraryFileRow, 'name' | 'type' | 'size' | 'createdAt' | 'url'> & { _id: string };

export function FileViewer({ file, files, onOpen, onClose, onSplit }: { file: ViewerFile; files: readonly ViewerFile[]; onOpen: (id: string) => void; onClose: () => void; onSplit?: () => void }): ReactElement {
  const t2 = useT();
  const paneLive = usePaneLive();
  const splitShown = useSplitShown();
  const root = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(true);
  const kind = viewerKind(file), ids = files.map((f) => f._id);
  const step = useCallback((d: 1 | -1) => {
    const next = neighbour(ids, file._id, d);
    if (next) onOpen(next);
  }, [ids, file._id, onOpen]);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const stepRef = useRef(step);
  stepRef.current = step;
  const liveRef = useRef(paneLive);
  liveRef.current = paneLive;
  useEffect(() => setFit(true), [file._id]);
  useEffect(() => {
    if (paneLive) root.current?.focus();
  }, [paneLive]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!liveRef.current) return;
      if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), closeRef.current());
      else if (e.key === 'ArrowRight') (e.preventDefault(), stepRef.current(1));
      else if (e.key === 'ArrowLeft') (e.preventDefault(), stepRef.current(-1));
    };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, []);
  const at = ids.indexOf(file._id);
  const body = !file.url ? <p className="fv-note">{t2('files.previewFailed')}</p>
    : kind === 'image' ? <img className={`fv-img ${fit ? 'fit' : ''}`} src={file.url} alt={file.name} draggable={false} onClick={() => setFit((v) => !v)} />
    : kind === 'video' ? <video className="fv-media" src={file.url} controls autoPlay={false} preload="metadata" />
    : kind === 'audio' ? <div className="fv-audio"><FileTile name={file.name} type={file.type} /><audio src={file.url} controls preload="metadata" /></div>
    : kind === 'pdf' ? <PdfPages url={file.url} />
    : kind === 'text' ? <TextBody file={file} />
    : (
      <div className="fv-none">
        <FileTile name={file.name} type={file.type} />
        <p>{t2('files.noPreview')}</p>
        <div className="fv-none-a">
          <button className="btn pri" onClick={() => openInApp(file)}>{t2('files.openApp')}</button>
          <button className="btn" onClick={() => saveFile(file)}>{t2('files.download')}</button>
        </div>
      </div>
    );
  return (
    <div className="fl-viewer" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={root}
        className={`fv-card ${kind}`}
        role="dialog"
        aria-modal="true"
        aria-label={t2('files.viewer', { name: file.name })}
        tabIndex={-1}
      >
        <div className="fv-bar">
          <div className="fv-title">
            <b title={file.name}>{file.name}</b>
            <span>{fileLabel(file)} · {fileSize(file.size)}{ids.length > 1 ? ` · ${at + 1} / ${ids.length}` : ''}</span>
          </div>
          <span className="sp" />
          {kind === 'pdf' || kind === 'text' ? <button className="btn ghost" onClick={() => void askAboutFile(file, kind)}>{I.compose}<span>{t2('content.ask.summarize')}</span></button> : null}
          {onSplit && !splitShown ? <button className="btn ghost" onClick={onSplit}>{I.split}<span>{t2('shell.split.open')}</span></button> : null}
          {kind !== 'other' ? <button className="btn ghost" onClick={() => openInApp(file)}>{I.external}<span>{t2('files.openApp')}</span></button> : null}
          <button className="btn ghost" onClick={() => saveFile(file)}>{I.download}<span>{t2('files.download')}</span></button>
          <button className="btn ghost icon" aria-label={t2('files.close')} title={t2('files.close')} onClick={onClose}>{I.x}</button>
        </div>
        <div className="fv-body">
          {ids.length > 1 ? <button className="fv-nav prev" aria-label={t2('files.prev')} title={t2('files.prev')} onClick={() => step(-1)}>{I.left}</button> : null}
          <div className={`fv-stage ${kind}`} key={file._id}>{body}</div>
          {ids.length > 1 ? <button className="fv-nav next" aria-label={t2('files.next')} title={t2('files.next')} onClick={() => step(1)}>{I.right}</button> : null}
        </div>
      </div>
    </div>
  );
}
