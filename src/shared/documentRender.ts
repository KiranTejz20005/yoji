// A document (its stored TipTap JSON) as a finished web page, HTML or Markdown: the shared link's page, the HTML and
// PDF exports and the Markdown download all come from here, so they read like the document does in yoji. Pure: it runs
// in the app, in Convex's default runtime and in tests. Text is always escaped, links keep only safe schemes and
// pictures only https, so a shared page can't carry a script.
import type { DocNode } from './documentMarkdown';

const escape = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A link's address when it is one a page may carry (web or mail), else null. */
export function safeHref(href: unknown): string | null {
  if (typeof href !== 'string') return null;
  const value = href.trim();
  return /^(https?:\/\/|mailto:)/i.test(value) ? value : null;
}

const safeImage = (src: unknown): string | null => (typeof src === 'string' && /^https:\/\//i.test(src.trim()) ? src.trim() : null);
const attrs = (node: DocNode): Record<string, unknown> => node.attrs ?? {};
const kids = (node: DocNode): DocNode[] => node.content ?? [];

export function parseContent(content: string): DocNode {
  try {
    const root = JSON.parse(content) as DocNode;
    if (root && root.type === 'doc') return root;
  } catch { /* an unreadable document renders empty */ }
  return { type: 'doc', content: [] };
}

function markOrder(type: string): number {
  return ({ link: 0, bold: 1, italic: 2, underline: 3, strike: 4, code: 5 } as Record<string, number>)[type] ?? 9;
}

function inlineHtml(node: DocNode): string {
  if (node.type === 'hardBreak') return '<br>';
  if (node.type === 'taskMention') return '<span class="chip">Task</span>';
  if (node.type !== 'text') return '';
  let html = escape(node.text ?? '');
  const marks = [...(node.marks ?? [])].sort((a, b) => markOrder(b.type) - markOrder(a.type));
  for (const mark of marks) {
    if (mark.type === 'bold') html = `<strong>${html}</strong>`;
    else if (mark.type === 'italic') html = `<em>${html}</em>`;
    else if (mark.type === 'underline') html = `<u>${html}</u>`;
    else if (mark.type === 'strike') html = `<s>${html}</s>`;
    else if (mark.type === 'code') html = `<code>${html}</code>`;
    else if (mark.type === 'link') {
      const href = safeHref(mark.attrs?.href);
      if (href) html = `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer nofollow">${html}</a>`;
    }
  }
  return html;
}

const inlines = (node: DocNode): string => kids(node).map(inlineHtml).join('');

function size(bytes: unknown): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function cellHtml(cell: DocNode, header: boolean): string {
  const a = attrs(cell), tag = header || cell.type === 'tableHeader' ? 'th' : 'td';
  const span = (name: 'colspan' | 'rowspan') => (typeof a[name] === 'number' && (a[name] as number) > 1 ? ` ${name}="${a[name]}"` : '');
  return `<${tag}${span('colspan')}${span('rowspan')}>${kids(cell).map(blockHtml).join('')}</${tag}>`;
}

function blockHtml(node: DocNode): string {
  const a = attrs(node);
  switch (node.type) {
    case 'paragraph': return `<p>${inlines(node) || '<br>'}</p>`;
    case 'heading': { const level = a.level === 1 || a.level === 2 || a.level === 3 ? a.level : 2; return `<h${level}>${inlines(node)}</h${level}>`; }
    case 'bulletList': return `<ul>${kids(node).map(blockHtml).join('')}</ul>`;
    case 'orderedList': return `<ol${typeof a.start === 'number' && a.start > 1 ? ` start="${a.start}"` : ''}>${kids(node).map(blockHtml).join('')}</ol>`;
    case 'taskList': return `<ul class="tasks">${kids(node).map(blockHtml).join('')}</ul>`;
    case 'listItem': return `<li>${kids(node).map(blockHtml).join('')}</li>`;
    case 'taskItem': return `<li class="task${a.checked ? ' done' : ''}"><span class="box" aria-hidden="true">${a.checked ? '&#10003;' : ''}</span><div>${kids(node).map(blockHtml).join('')}</div></li>`;
    case 'blockquote': return `<blockquote>${kids(node).map(blockHtml).join('')}</blockquote>`;
    case 'codeBlock': return `<pre><code>${escape(kids(node).map((c) => c.text ?? '').join(''))}</code></pre>`;
    case 'horizontalRule': return '<hr>';
    case 'image': {
      const src = safeImage(a.src);
      return src ? `<figure><img src="${escape(src)}" alt="${escape(String(a.alt ?? ''))}" loading="lazy">${a.title ? `<figcaption>${escape(String(a.title))}</figcaption>` : ''}</figure>` : '';
    }
    case 'fileAttachment': {
      const src = safeImage(a.src), name = escape(String(a.name ?? 'File')), meta = size(a.size);
      return `<p class="file">${src ? `<a href="${escape(src)}" target="_blank" rel="noopener noreferrer nofollow">${name}</a>` : name}${meta ? ` <span class="meta">${meta}</span>` : ''}</p>`;
    }
    case 'pageLink': return `<p class="page">${escape(String(a.title || 'Untitled'))}</p>`;
    case 'table': {
      const rows = kids(node);
      return `<div class="table"><table>${rows.map((row, i) => `<tr>${kids(row).map((cell) => cellHtml(cell, i === 0 && kids(row).every((c) => c.type === 'tableHeader'))).join('')}</tr>`).join('')}</table></div>`;
    }
    default: return '';
  }
}

/** The document's blocks as HTML, no page around them. */
export function documentBodyHtml(content: string): string {
  return kids(parseContent(content)).map(blockHtml).join('\n');
}

/** The type and spacing of the document in yoji, as one block of CSS for the shared page, the exports and the PDF. */
export const DOCUMENT_CSS = `
:root{color-scheme:light;--bg:#f5f5f4;--paper:#fff;--text:#1b1b1f;--text-2:#44464d;--text-3:#6b6f76;--line:#e6e6e9;--code:#f3f3f5;--acc:#B32FB4;--acc-fill:#E44DE4}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.7 -apple-system,BlinkMacSystemFont,"SF Pro Text","Inter","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.bar{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:8px;padding:10px 20px;background:color-mix(in oklab,var(--bg) 88%,transparent);backdrop-filter:blur(8px);border-bottom:1px solid var(--line);font-size:13px}
.bar .brand{font-weight:600;letter-spacing:-.01em;margin-right:auto;color:var(--text-2)}
.bar a,.bar button{font:inherit;color:var(--text-2);background:var(--paper);border:1px solid var(--line);border-radius:7px;padding:5px 11px;text-decoration:none;cursor:pointer}
.bar a:hover,.bar button:hover{border-color:var(--text-3);color:var(--text)}
.page{width:min(820px,calc(100% - 32px));margin:28px auto 80px;padding:56px 64px 72px;background:var(--paper);border:1px solid var(--line);border-radius:12px}
.title{margin:0 0 6px;font:600 34px/1.22 -apple-system,BlinkMacSystemFont,"SF Pro Display","Inter","Segoe UI",system-ui,sans-serif;letter-spacing:-.024em;overflow-wrap:anywhere}
.meta-line{margin:0 0 22px;font-size:13px;color:var(--text-3)}
.prose{overflow-wrap:anywhere}
.prose>*:first-child{margin-top:0}
.prose p{margin:12px 0 0}
.prose h1,.prose h2,.prose h3{color:var(--text);font-weight:600;line-height:1.3;margin-bottom:0}
.prose h1{font-size:24px;letter-spacing:-.02em;margin-top:32px}
.prose h2{font-size:20px;letter-spacing:-.018em;margin-top:28px}
.prose h3{font-size:16.5px;letter-spacing:-.012em;margin-top:22px}
.prose :is(h1,h2,h3)+*{margin-top:6px}
.prose ul,.prose ol{margin:12px 0 0;padding-left:22px}
.prose li{margin-top:4px}.prose li>p{margin:0}
.prose ul.tasks{padding-left:2px;list-style:none}
.prose li.task{display:flex;gap:10px;align-items:flex-start}
.prose li.task .box{flex:none;width:15px;height:15px;margin-top:5px;border:1px solid var(--text-3);border-radius:4px;display:grid;place-items:center;font-size:11px;line-height:1;color:#fff}
.prose li.task.done .box{background:var(--acc-fill);border-color:var(--acc-fill)}
.prose li.task.done>div{color:var(--text-3);text-decoration:line-through}
.prose li.task>div{flex:1;min-width:0}
.prose blockquote{margin:12px 0 0;border-left:2px solid #c9c9cf;padding-left:14px;color:var(--text-2)}
.prose code{background:var(--code);font:.86em/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;padding:2px 5px;border-radius:4px}
.prose pre{background:var(--code);border:1px solid var(--line);border-radius:6px;padding:12px 16px;overflow:auto;margin:12px 0 4px}
.prose pre code{display:block;padding:0;background:none;color:var(--text-2);font:13px/1.65 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre}
.prose hr{border:0;border-top:1px solid #d6d6db;margin:24px 0}
.prose a{color:var(--acc);text-decoration:underline;text-underline-offset:2px}
.prose figure{margin:16px 0 0}.prose img{max-width:100%;height:auto;border-radius:6px;display:block}
.prose figcaption{margin-top:6px;font-size:13px;color:var(--text-3)}
.prose .table{margin:14px 0 0;overflow-x:auto}
.prose table{border-collapse:collapse;width:100%}
.prose th,.prose td{border:1px solid var(--line);padding:7px 11px;text-align:left;vertical-align:top}
.prose th{background:var(--code);font-weight:600}
.prose td>p,.prose th>p{margin:0}
.prose .chip{display:inline-block;padding:0 7px;border-radius:5px;background:var(--code);font-size:.88em;color:var(--text-2)}
.prose .file{display:inline-block;padding:6px 10px;border:1px solid var(--line);border-radius:7px;background:var(--code)}
.prose .meta{color:var(--text-3);font-size:13px}
.prose .page{color:var(--text-2)}
.foot{margin:-56px auto 56px;width:min(820px,calc(100% - 32px));text-align:center;font-size:12px;color:var(--text-3)}
@media(max-width:700px){.page{padding:28px 20px 48px;margin-top:14px;border-radius:8px}.title{font-size:28px}.bar .label{display:none}}
@media print{body{background:#fff}.bar,.foot{display:none}.page{margin:0;width:auto;border:0;border-radius:0;padding:0}.prose a{color:inherit}.prose :is(h1,h2,h3){break-after:avoid}.prose :is(pre,table,figure,blockquote){break-inside:avoid}@page{margin:18mm 16mm}}
`;

export interface PageOptions {
  title: string;
  content: string;
  updatedAt?: number;
  /** The shared link's own address: shows the download bar with links to it (`?format=`). */
  shareUrl?: string;
  /** The page's script nonce (its content security policy allows only that one script): without it the page has no script and no print button. */
  nonce?: string;
}

const dateOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** The document as one self-contained HTML page: what the shared link serves, what the HTML export saves and the PDF prints. */
export function documentPage({ title, content, updatedAt, shareUrl, nonce }: PageOptions): string {
  const name = title.trim() || 'Untitled';
  const bar = shareUrl
    ? `<div class="bar"><span class="brand">yoji</span>${nonce ? '<button type="button" id="print">Save as PDF</button>' : ''}<a href="${escape(shareUrl)}?format=docx" download>Word</a><a href="${escape(shareUrl)}?format=md" download>Markdown</a><a href="${escape(shareUrl)}?format=html" download>HTML</a></div>`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escape(name)}</title><style>${DOCUMENT_CSS}</style></head><body>${bar}<article class="page"><h1 class="title">${escape(name)}</h1>${updatedAt ? `<p class="meta-line">Updated ${dateOf(updatedAt)}</p>` : ''}<div class="prose">${documentBodyHtml(content)}</div></article>${shareUrl ? '<p class="foot">Shared from yoji</p>' : ''}${shareUrl && nonce ? `<script nonce="${escape(nonce)}">document.getElementById('print').addEventListener('click',function(){window.print()})</script>` : ''}</body></html>`;
}

// Markdown out ---------------------------------------------------------------------------------------------------

function inlineMd(node: DocNode): string {
  if (node.type === 'hardBreak') return '  \n';
  if (node.type === 'taskMention') return 'Task';
  if (node.type !== 'text') return '';
  let text = (node.text ?? '').replace(/([\\`*_[\]])/g, '\\$1');
  const types = new Set((node.marks ?? []).map((m) => m.type));
  if (types.has('code')) text = `\`${node.text ?? ''}\``;
  if (types.has('bold')) text = `**${text}**`;
  if (types.has('italic')) text = `*${text}*`;
  if (types.has('strike')) text = `~~${text}~~`;
  const link = (node.marks ?? []).find((m) => m.type === 'link');
  const href = link ? safeHref(link.attrs?.href) : null;
  return href ? `[${text}](${href})` : text;
}

const inlineMds = (node: DocNode): string => kids(node).map(inlineMd).join('');

function indentBlock(text: string, first: string, rest: string): string {
  return text.split('\n').map((line, i) => (i === 0 ? first + line : line ? rest + line : line)).join('\n');
}

function listMd(node: DocNode): string {
  const ordered = node.type === 'orderedList', start = typeof attrs(node).start === 'number' ? (attrs(node).start as number) : 1;
  return kids(node).map((item, i) => {
    const mark = node.type === 'taskList' ? `- [${attrs(item).checked ? 'x' : ' '}] ` : ordered ? `${start + i}. ` : '- ';
    const body = kids(item).map(blockMd).join('\n');
    return indentBlock(body, mark, ' '.repeat(mark.length));
  }).join('\n');
}

function tableMd(node: DocNode): string {
  const rows = kids(node).map((row) => kids(row).map((cell) => kids(cell).map((b) => inlineMds(b)).join(' ').replace(/\|/g, '\\|').replace(/\n/g, ' ')));
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => `| ${[...r, ...Array(width - r.length).fill('')].join(' | ')} |`;
  return [pad(rows[0]!), `| ${Array(width).fill('---').join(' | ')} |`, ...rows.slice(1).map(pad)].join('\n');
}

function blockMd(node: DocNode): string {
  const a = attrs(node);
  switch (node.type) {
    case 'paragraph': return inlineMds(node);
    case 'heading': return `${'#'.repeat(typeof a.level === 'number' ? a.level : 2)} ${inlineMds(node)}`;
    case 'bulletList': case 'orderedList': case 'taskList': return listMd(node);
    case 'blockquote': return kids(node).map(blockMd).join('\n\n').split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');
    case 'codeBlock': { const code = kids(node).map((c) => c.text ?? '').join(''); const fence = code.includes('```') ? '~~~' : '```'; return `${fence}\n${code}\n${fence}`; }
    case 'horizontalRule': return '---';
    case 'image': { const src = safeImage(a.src); return src ? `![${String(a.alt ?? '')}](${src})` : ''; }
    case 'fileAttachment': { const src = safeImage(a.src); return src ? `[${String(a.name ?? 'File')}](${src})` : String(a.name ?? 'File'); }
    case 'pageLink': return String(a.title || 'Untitled');
    case 'table': return tableMd(node);
    default: return '';
  }
}

/** The document as Markdown, its title first as a level 1 heading. */
export function documentMarkdownText(title: string, content: string): string {
  const body = kids(parseContent(content)).map(blockMd).join('\n\n');
  return `# ${title.trim() || 'Untitled'}\n\n${body}\n`.replace(/\n{3,}/g, '\n\n');
}

/** A file-name-safe version of a title. */
export function exportName(title: string): string {
  const name = title.trim().replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return name || 'Untitled';
}
