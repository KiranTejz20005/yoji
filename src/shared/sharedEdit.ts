// Editing a shared document from its link. The shared page edits Markdown, so a document can only be shared for editing
// when Markdown can hold everything in it; otherwise an edit through the link would quietly drop an attached file, a task
// mention or a page link. These rules are pure so convex (the check at share time, the write) and the tests agree.
import { documentTitle, MAX_DOCUMENT_LENGTH, MAX_DOCUMENT_TITLE, parseDocument } from './documentContent';
import { markdownBlocks, type DocNode } from './documentMarkdown';

/** The nodes and marks Markdown holds: what `documentMarkdownText` writes and `markdownBlocks` reads back. */
const NODES = new Set(['doc', 'paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'listItem', 'taskItem', 'blockquote', 'codeBlock', 'horizontalRule', 'hardBreak', 'text', 'table', 'tableRow', 'tableCell', 'tableHeader', 'image']);
const MARKS = new Set(['bold', 'italic', 'strike', 'code', 'link']);
const NAMES: Record<string, string> = { fileAttachment: 'an attached file', pageLink: 'a link to another page', taskMention: 'a task mention' };

/** Why this document can't be shared for editing, or null when it can. */
export function editBlocker(content: string): string | null {
  let found: string | null = null;
  const visit = (node: unknown): void => {
    if (found || !node || typeof node !== 'object') return;
    const n = node as DocNode;
    if (!NODES.has(n.type)) { found = NAMES[n.type] ?? `“${n.type}” content`; return; }
    const bad = (n.marks ?? []).find((m) => !MARKS.has(m.type));
    if (bad) { found = `${bad.type} formatting`; return; }
    if (n.type === 'tableCell' || n.type === 'tableHeader') {
      const span = (x: unknown) => x === undefined || x === null || x === 1;
      if (!span(n.attrs?.colspan) || !span(n.attrs?.rowspan)) { found = 'merged table cells'; return; }
    }
    for (const child of n.content ?? []) visit(child);
  };
  visit(parseDocument(content));
  return found ? `This document has ${found}, which a shared editor can’t keep. Share it view-only instead.` : null;
}

export const MAX_EDIT_CHARS = MAX_DOCUMENT_LENGTH;

/**
 * The document an edited Markdown page makes: a leading level 1 heading is the title, the rest is the body. Throws a
 * message fit to show when it can't be saved (too long, or Markdown the document can't hold).
 */
export function markdownToDocument(markdown: string, fallbackTitle: string): { title: string; content: string } {
  if (markdown.length > MAX_EDIT_CHARS) throw new Error('This is too long to save (250,000 character limit)');
  const text = markdown.replace(/\r\n?/g, '\n');
  let blocks = markdownBlocks(text);
  let title = fallbackTitle;
  const first = blocks[0];
  if (first?.type === 'heading' && first.attrs?.level === 1) {
    const t = (first.content ?? []).map((n) => n.text ?? '').join('').trim();
    if (t) { title = t; blocks = blocks.slice(1); }
  }
  const content = JSON.stringify({ type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] });
  if (content.length > MAX_DOCUMENT_LENGTH) throw new Error('This is too long to save (250,000 character limit)');
  parseDocument(content);
  return { title: documentTitle(title.slice(0, MAX_DOCUMENT_TITLE)), content };
}
