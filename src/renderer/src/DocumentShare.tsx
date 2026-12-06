// The Share dialog of an open document: makes its link (an unguessable address anyone can read, never edit), copies it
// and stops sharing. What the link shows is the document as last saved, with downloads as PDF, Word and Markdown.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { toast } from './store';
import { documentError, shareAddress, type DocumentsSource, type ShareChange, type ShareLink } from '../../shared/documents';
import { useT } from '../../shared/i18n/react';
import { parseWhen } from '../../shared/naturalTime';

const DAY = 86400e3;
/** The expiry choices: key, and how far out from now (null for never). */
export const EXPIRY_CHOICES = [['never', null], ['day', DAY], ['week', 7 * DAY], ['month', 30 * DAY]] as const;
const dateText = (ms: number): string => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(ms);

export function DocumentShare({ source, documentId, convexUrl, onClose }: { source: DocumentsSource; documentId: string; convexUrl: string; onClose: () => void }): ReactElement {
  const t = useT();
  const [link, setLink] = useState<ShareLink | null | undefined>(undefined), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const supported = !!(source.shareStatus && source.share && source.unshare);
  useEffect(() => {
    let live = true;
    if (!source.shareStatus) { setLink(null); return; }
    source.shareStatus(documentId).then((found) => { if (live) setLink(found); }, (e) => { if (live) { setLink(null); setError(t('docs.share.unavailable')); console.warn(`share status: ${documentError(e)}`); } });
    return () => { live = false; };
  }, [source, documentId, t]);
  useEffect(() => box.current?.querySelector<HTMLButtonElement>('button')?.focus(), [link]);
  const address = link ? shareAddress(convexUrl, link.token) : '';
  const work = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(t('docs.share.failed', { error: documentError(e) })); } finally { setBusy(false); }
  };
  const create = () => work(async () => setLink(await source.share!(documentId)));
  const change = (patch: ShareChange) => work(async () => { setLink(await source.updateShare!(documentId, patch)); toast(t('docs.share.updated'), false, 'success'); });
  const [typed, setTyped] = useState('');
  const typedAt = parseWhen(typed);
  const stop = () => work(async () => { await source.unshare!(documentId); setLink(null); toast(t('docs.share.stopped'), false, 'success'); });
  const copy = () => void navigator.clipboard.writeText(address).then(() => toast(t('docs.share.copied'), false, 'success'), () => setError(t('docs.copyTextFailed')));
  return (
    <div className="docs-dialog-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div ref={box} className="docs-dialog docs-share" role="dialog" aria-modal="true" aria-labelledby="document-share-title" onKeyDown={(event) => {
        if (event.key === 'Escape') { event.stopPropagation(); if (!busy) onClose(); return; }
        if (event.key !== 'Tab') return;
        const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled)')];
        if (!buttons.length) { event.preventDefault(); return; }
        const first = buttons[0]!, last = buttons[buttons.length - 1]!;
        if (event.shiftKey && event.target === first) { event.preventDefault(); last.focus(); }
        if (!event.shiftKey && event.target === last) { event.preventDefault(); first.focus(); }
      }}>
        <h2 id="document-share-title">{t('docs.share.title')}</h2>
        <p>{t('docs.share.body')}</p>
        {link === undefined ? <p className="docs-share-note">{t('docs.share.loading')}</p> : link ? <>
          <div className="docs-share-link">
            <input readOnly value={address} aria-label={t('docs.share.link')} onFocus={(event) => event.currentTarget.select()} />
            <button className="btn" onClick={copy}>{t('docs.share.copy')}</button>
          </div>
          <p className="docs-share-note">{t('docs.share.live')}</p>
          {source.updateShare ? <>
            <label className="docs-share-field"><span>{t('docs.share.access')}</span>
              <select disabled={busy} value={link.mode} onChange={(e) => void change({ mode: e.target.value === 'edit' ? 'edit' : 'view' })}>
                <option value="view">{t('docs.share.mode.view')}</option>
                <option value="edit">{t('docs.share.mode.edit')}</option>
              </select>
            </label>
            {link.mode === 'edit' ? <p className="docs-share-note docs-share-warn">{t('docs.share.editWarn')}</p> : null}
            <label className="docs-share-field"><span>{t('docs.share.expires')}</span>
              <select disabled={busy} value="" onChange={(e) => { const choice = EXPIRY_CHOICES.find(([key]) => key === e.target.value); if (choice) void change({ expiresAt: choice[1] === null ? null : Date.now() + choice[1] }); }}>
                <option value="" disabled>{link.expiresAt === null ? t('docs.share.expiry.never') : t('docs.share.expiry.current', { when: dateText(link.expiresAt) })}</option>
                {EXPIRY_CHOICES.map(([key]) => <option key={key} value={key}>{t(`docs.share.expiry.${key}`)}</option>)}
              </select>
            </label>
            <input className="docs-share-type" type="text" value={typed} disabled={busy} placeholder={t('docs.share.expiry.type')} aria-label={t('docs.share.expiry.type')} aria-invalid={!!typed.trim() && typedAt === null}
              onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && typedAt !== null) { setTyped(''); void change({ expiresAt: typedAt }); } }} />
            {typed.trim() && typedAt === null ? <p className="docs-share-note docs-share-error">{t('docs.share.expiry.unknown')}</p> : null}
            <p className={`docs-share-note${link.expired ? ' docs-share-error' : ''}`}>{link.expired ? t('docs.share.expiredNote') : link.expiresAt !== null ? t('docs.share.expiresNote', { when: dateText(link.expiresAt) }) : null}</p>
          </> : null}
        </> : null}
        {error && <p className="docs-share-error" role="alert">{error}</p>}
        <div>
          {link ? <button className="btn ghost docs-share-stop" disabled={busy} onClick={stop}>{t('docs.share.stop')}</button> : link === null && supported ? <button className="btn" disabled={busy} onClick={create}>{busy ? t('docs.share.creating') : t('docs.share.create')}</button> : null}
          <button className="btn ghost" disabled={busy} onClick={onClose}>{t('docs.share.done')}</button>
        </div>
      </div>
    </div>
  );
}
