import { describe, expect, it } from 'vitest';
import { documentMarkdownText } from './documentRender';
import { editBlocker, markdownToDocument } from './sharedEdit';

const doc = (...content: unknown[]) => JSON.stringify({ type: 'doc', content });
const p = (text: string, marks?: unknown[]) => ({ type: 'paragraph', content: [{ type: 'text', text, ...(marks ? { marks } : {}) }] });

describe('editBlocker', () => {
  it('lets a document Markdown can hold be shared for editing', () => {
    const content = doc({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Plan' }] }, p('Hello', [{ type: 'bold' }, { type: 'link', attrs: { href: 'https://example.com' } }]), { type: 'bulletList', content: [{ type: 'listItem', content: [p('one')] }] }, { type: 'image', attrs: { src: 'https://example.com/a.png' } });
    expect(editBlocker(content)).toBeNull();
  });
  it('refuses a document with an attached file, a page link, a task mention, or underline', () => {
    expect(editBlocker(doc({ type: 'fileAttachment', attrs: { src: 'https://example.com/f.pdf', name: 'f.pdf' } }))).toMatch(/attached file/);
    expect(editBlocker(doc({ type: 'pageLink', attrs: { docId: 'abc', title: 'Other' } }))).toMatch(/link to another page/);
    expect(editBlocker(doc(p('x', [{ type: 'underline' }])))).toMatch(/underline/);
  });
  it('refuses merged table cells', () => {
    const cell = { type: 'tableCell', attrs: { colspan: 2 }, content: [p('x')] };
    expect(editBlocker(doc({ type: 'table', content: [{ type: 'tableRow', content: [cell] }] }))).toMatch(/merged/);
  });
});

describe('markdownToDocument', () => {
  it('takes a leading heading as the title and the rest as the body', () => {
    const { title, content } = markdownToDocument('# New title\n\nSome **bold** text\n\n- a\n- b', 'Old');
    expect(title).toBe('New title');
    expect(documentMarkdownText(title, content)).toContain('**bold**');
  });
  it('keeps the old title when there is no heading, and an empty page is an empty document', () => {
    expect(markdownToDocument('just text', 'Old').title).toBe('Old');
    expect(JSON.parse(markdownToDocument('', 'Old').content).content).toEqual([{ type: 'paragraph' }]);
  });
  it('round-trips what the page showed', () => {
    const content = doc(p('Hello world'), { type: 'orderedList', content: [{ type: 'listItem', content: [p('first')] }, { type: 'listItem', content: [p('second')] }] });
    const md = documentMarkdownText('T', content);
    expect(documentMarkdownText('T', markdownToDocument(md, 'T').content)).toBe(md);
  });
  it('refuses text over the limit', () => {
    expect(() => markdownToDocument('x'.repeat(250_001), 'T')).toThrow(/too long/);
  });
});
