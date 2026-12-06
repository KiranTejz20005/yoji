// A file chosen to import as a new document: Word (.docx), Markdown (.md) or plain text (.txt). The result is checked
// with the same rules as any saved document, so an import can never store something the editor can't open.
import { MAX_DOCUMENT_LENGTH, MAX_DOCUMENT_TITLE, parseDocument } from './documentContent';
import { markdownBlocks, type DocNode } from './documentMarkdown';
import { readDocx } from './docxReader';

export const IMPORT_EXTENSIONS = ['docx', 'md', 'markdown', 'txt'] as const;
export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

export interface ImportedDocument { title: string; content: string }

const extensionOf = (name: string): string => (name.split('.').pop() ?? '').toLowerCase();
const baseName = (name: string): string => name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim();

function plainBlocks(text: string): DocNode[] {
  return text.split(/\n{2,}/).map((chunk) => chunk.replace(/\n+$/, '')).filter((chunk) => chunk.trim()).map((chunk) => {
    const content: DocNode[] = [];
    chunk.split('\n').forEach((line, i) => { if (i) content.push({ type: 'hardBreak' }); if (line) content.push({ type: 'text', text: line }); });
    return { type: 'paragraph', content };
  });
}

/** A leading level 1 heading is the title, so it isn't repeated in the body. */
function titled(blocks: DocNode[], fallback: string): { title: string; blocks: DocNode[] } {
  const first = blocks[0];
  if (first?.type === 'heading' && first.attrs?.level === 1) {
    const title = (first.content ?? []).map((n) => n.text ?? '').join('').trim();
    if (title) return { title, blocks: blocks.slice(1) };
  }
  return { title: fallback, blocks };
}

function finish(title: string, blocks: DocNode[]): ImportedDocument {
  const doc: DocNode = { type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] };
  const content = JSON.stringify(doc);
  if (content.length > MAX_DOCUMENT_LENGTH) throw new Error('This file is too large to import (250,000 character limit)');
  parseDocument(content);
  return { title: (title.trim() || 'Untitled').slice(0, MAX_DOCUMENT_TITLE), content };
}

/** The document a file makes. Throws a message fit to show when the file can't be imported. */
export async function importDocument(name: string, bytes: Uint8Array): Promise<ImportedDocument> {
  if (bytes.length > MAX_IMPORT_BYTES) throw new Error('This file is too large to import (20 MB limit)');
  const kind = extensionOf(name), fallback = baseName(name);
  if (kind === 'docx') {
    const { title, doc } = await readDocx(bytes);
    return finish(title ?? fallback, doc.content ?? []);
  }
  if (kind === 'md' || kind === 'markdown' || kind === 'txt') {
    const text = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    if (kind === 'txt') return finish(fallback, plainBlocks(text));
    const { title, blocks } = titled(markdownBlocks(text), fallback);
    try { return finish(title, blocks); } catch { return finish(title, plainBlocks(text)); }
  }
  throw new Error(`Can’t import .${kind || 'this'} files. Use Word (.docx), Markdown (.md) or text (.txt).`);
}
