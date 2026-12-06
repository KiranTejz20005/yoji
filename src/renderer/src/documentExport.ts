// Saves the open document as a PDF, Word, Markdown or HTML file, written from the document as it is on screen. The PDF
// is printed by the app's main process (the browser build prints from the browser instead); the rest are made here.
import { downloadFile } from './download';
import { inElectron, bridge } from './platform';
import { toast } from './store';
import { documentMarkdownText, documentPage, exportName } from '../../shared/documentRender';
import { documentDocx, DOCX_TYPE } from '../../shared/docxWriter';
import { t } from '../../shared/i18n';

export type ExportFormat = 'pdf' | 'docx' | 'md' | 'html';

const blobUrl = (data: BlobPart, type: string): string => URL.createObjectURL(new Blob([data], { type }));

/** The browser build's PDF: the page opens and its print dialog saves it. */
function printInBrowser(html: string): void {
  const url = blobUrl(html, 'text/html');
  const win = window.open(url, '_blank');
  if (!win) throw new Error(t('shell.web.blocked'));
  win.addEventListener('load', () => win.print());
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
}

/** Exports a document; a failure shows as a toast, never throws. `content` is the document's JSON as the editor holds it. */
export async function exportDocument(format: ExportFormat, title: string, content: string): Promise<void> {
  const name = `${exportName(title)}.${format}`;
  try {
    if (format === 'pdf') {
      const html = documentPage({ title, content });
      const pdf = await bridge.documentPdf(html);
      if (pdf) return await downloadFile(name, async () => blobUrl(pdf, 'application/pdf'));
      if (inElectron) throw new Error(t('docs.export.pdfFailed'));
      return printInBrowser(html);
    }
    if (format === 'docx') return await downloadFile(name, async () => blobUrl(documentDocx(title, content) as BlobPart, DOCX_TYPE));
    if (format === 'md') return await downloadFile(name, async () => blobUrl(documentMarkdownText(title, content), 'text/markdown;charset=utf-8'));
    return await downloadFile(name, async () => blobUrl(documentPage({ title, content }), 'text/html;charset=utf-8'));
  } catch (e) {
    toast(t('docs.export.failed', { error: e instanceof Error ? e.message : String(e) }), false, 'error');
  }
}
