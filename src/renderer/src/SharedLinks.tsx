// "Shared by you": every document with a link, its access and expiry, with Copy link and Stop sharing. Opened from the
// Documents list; the link's own settings are in each document's Share dialog.
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { toast } from './store';
import { documentError, shareAddress, type DocumentsSource, type SharedDocument } from '../../shared/documents';
import { useT } from '../../shared/i18n/react';

const dateText = (ms: number): string => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(ms);

export function SharedLinks({ source, convexUrl, onClose }: { source: DocumentsSource; convexUrl: string; onClose: () => void }): ReactElement {
  const t = useT();
  const [rows, setRows] = useState<SharedDocument[] | null | undefined>(undefined), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const load = () => {
    if (!source.listShares) { setRows(null); return; }
    source.listShares().then(setRows, (e) => { setRows(null); setError(t('docs.share.unavailable')); console.warn(`share list: ${documentError(e)}`); });
  };
  useEffect(load, [source]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => box.current?.querySelector<HTMLButtonElement>('button')?.focus(), [rows === undefined]);
  const copy = (row: SharedDocument) => void navigator.clipboard.writeText(shareAddress(convexUrl, row.token)).then(() => toast(t('docs.share.copied'), false, 'success'), () => setError(t('docs.copyTextFailed')));
  const stop = async (row: SharedDocument) => {
    setBusy(row.documentId); setError(null);
    try { await source.unshare!(row.documentId); setRows((now) => now?.filter((r) => r.documentId !== row.documentId) ?? now); toast(t('docs.share.stopped'), false, 'success'); }
    catch (e) { setError(t('docs.share.failed', { error: documentError(e) })); } finally { setBusy(null); }
  };
  return (
    <div className="docs-dialog-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={box} className="docs-dialog docs-share docs-shared-list" role="dialog" aria-modal="true" aria-labelledby="shared-links-title" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
        <h2 id="shared-links-title">{t('docs.share.list.title')}</h2>
        {rows === undefined ? <p className="docs-share-note">{t('docs.share.loading')}</p> : !rows?.length ? <p className="docs-share-note">{t('docs.share.list.empty')}</p> : (
          <ul className="docs-shared-rows">
            {rows.map((row) => (
              <li key={row.documentId}>
                <div className="docs-shared-main">
                  <b title={row.title}>{row.title || t('docs.untitled')}</b>
                  <span className={row.expired ? 'docs-share-error' : 'docs-share-note'}>
                    {t(`docs.share.mode.${row.mode}`)} · {row.expired ? t('docs.share.list.expired') : row.expiresAt === null ? t('docs.share.list.never') : t('docs.share.list.until', { when: dateText(row.expiresAt) })}
                  </span>
                </div>
                <button className="btn ghost" onClick={() => copy(row)}>{t('docs.share.copy')}</button>
                <button className="btn ghost docs-share-stop-row" disabled={busy === row.documentId} onClick={() => void stop(row)}>{t('docs.share.stop')}</button>
              </li>
            ))}
          </ul>
        )}
        {error && <p className="docs-share-error" role="alert">{error}</p>}
        <div><button className="btn ghost" onClick={onClose}>{t('docs.share.list.close')}</button></div>
      </div>
    </div>
  );
}
