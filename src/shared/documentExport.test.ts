import { describe, expect, it } from 'vitest';
import { parseDocument } from './documentContent';
import { importDocument } from './documentImport';
import { shareAddress } from './documents';
import { documentBodyHtml, documentMarkdownText, documentPage, exportName, safeHref } from './documentRender';
import { documentDocx } from './docxWriter';
import { readDocx } from './docxReader';

const text = (value: string, ...marks: string[]) => ({ type: 'text', text: value, ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}) });
const p = (...content: object[]) => ({ type: 'paragraph', content });
const li = (...content: object[]) => ({ type: 'listItem', content });

const DOC = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [text('Plan')] },
    p(text('Plain '), text('bold', 'bold'), text(' '), text('italic', 'italic'), text(' '), { type: 'text', text: 'link', marks: [{ type: 'link', attrs: { href: 'https://example.com/a?b=1&c=2' } }] }),
    { type: 'heading', attrs: { level: 2 }, content: [text('Steps')] },
    { type: 'bulletList', content: [li(p(text('one')), { type: 'bulletList', content: [li(p(text('nested')))] }), li(p(text('two')))] },
    { type: 'orderedList', content: [li(p(text('first'))), li(p(text('second')))] },
    { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(text('done'))] }, { type: 'taskItem', attrs: { checked: false }, content: [p(text('todo'))] }] },
    { type: 'blockquote', content: [p(text('quoted'))] },
    { type: 'codeBlock', content: [text('const a = 1;\nconst b = 2;')] },
    { type: 'horizontalRule' },
    { type: 'table', content: [
      { type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 1, rowspan: 1 }, content: [p(text('Name'))] }, { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1 }, content: [p(text('Qty'))] }] },
      { type: 'tableRow', content: [{ type: 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [p(text('Pens'))] }, { type: 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [p(text('3'))] }] },
    ] },
  ],
};
const CONTENT = JSON.stringify(DOC);

describe('the sample is a valid document', () => {
  it('passes the same check as a saved document', () => { expect(() => parseDocument(CONTENT)).not.toThrow(); });
});

describe('HTML', () => {
  const html = documentBodyHtml(CONTENT);
  it('keeps structure and formatting', () => {
    expect(html).toContain('<h1>Plan</h1>');
    expect(html).toContain('<h2>Steps</h2>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>italic</em>');
    expect(html).toContain('<ul><li><p>one</p><ul><li><p>nested</p></li></ul></li>');
    expect(html).toContain('<ol><li><p>first</p></li>');
    expect(html).toContain('class="task done"');
    expect(html).toContain('<blockquote><p>quoted</p></blockquote>');
    expect(html).toContain('<pre><code>const a = 1;\nconst b = 2;</code></pre>');
    expect(html).toContain('<hr>');
    expect(html).toContain('<th><p>Name</p></th>');
    expect(html).toContain('<td><p>Pens</p></td>');
  });
  it('escapes text and keeps only safe links', () => {
    const evil = JSON.stringify({ type: 'doc', content: [p({ type: 'text', text: '<script>alert(1)</script>', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }), { type: 'image', attrs: { src: 'http://insecure.test/x.png' } }] });
    const out = documentBodyHtml(evil);
    expect(out).not.toContain('<script>');
    expect(out).toContain('&#60;script&#62;');
    expect(out).not.toContain('javascript:');
    expect(out).not.toContain('<img');
    expect(safeHref('https://a.test')).toBe('https://a.test');
    expect(safeHref('mailto:a@b.test')).toBe('mailto:a@b.test');
    expect(safeHref('data:text/html,x')).toBeNull();
  });
  it('is a whole page with a download bar for a shared link', () => {
    const page = documentPage({ title: 'A <b>', content: CONTENT, updatedAt: Date.UTC(2026, 0, 2), shareUrl: 'https://x.convex.site/share/abc' });
    expect(page).toContain('<title>A &#60;b&#62;</title>');
    expect(page).toContain('Updated 2026-01-02');
    expect(page).toContain('?format=docx');
    expect(page).toContain('noindex');
    expect(documentPage({ title: 'T', content: CONTENT })).not.toContain('class="bar"');
  });
});

describe('Markdown', () => {
  it('writes the title, headings, lists, tasks, quote, code and table', () => {
    const md = documentMarkdownText('Plan doc', CONTENT);
    expect(md.startsWith('# Plan doc\n\n# Plan\n')).toBe(true);
    expect(md).toContain('**bold**');
    expect(md).toContain('[link](https://example.com/a?b=1&c=2)');
    expect(md).toContain('- one\n  - nested\n- two');
    expect(md).toContain('1. first\n2. second');
    expect(md).toContain('- [x] done\n- [ ] todo');
    expect(md).toContain('> quoted');
    expect(md).toContain('```\nconst a = 1;\nconst b = 2;\n```');
    expect(md).toContain('| Name | Qty |\n| --- | --- |\n| Pens | 3 |');
  });
  it('round-trips through the importer', async () => {
    const md = documentMarkdownText('Plan doc', CONTENT);
    const out = await importDocument('plan.md', new TextEncoder().encode(md));
    expect(out.title).toBe('Plan doc');
    expect(() => parseDocument(out.content)).not.toThrow();
    expect(out.content).toContain('"orderedList"');
    expect(out.content).toContain('"table"');
  });
});

describe('Word', () => {
  const bytes = documentDocx('Plan doc', CONTENT);
  it('is a zip with the parts Word needs', () => {
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    const raw = new TextDecoder('latin1').decode(bytes);
    for (const part of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels']) expect(raw).toContain(part);
  });
  it('reads back as the same structure', async () => {
    const { title, doc } = await readDocx(bytes);
    expect(title).toBe('Plan doc');
    expect((doc.content ?? []).map((n) => n.type)).toEqual(['heading', 'paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'blockquote', 'codeBlock', 'horizontalRule', 'table', 'paragraph']);
    const bullets = (doc.content ?? []).find((n) => n.type === 'bulletList')!;
    expect(bullets.content).toHaveLength(2);
    expect(bullets.content![0]!.content!.some((n) => n.type === 'bulletList')).toBe(true);
    const tasks = (doc.content ?? []).find((n) => n.type === 'taskList')!;
    expect(tasks.content!.map((i) => i.attrs?.checked)).toEqual([true, false]);
    const paragraph = JSON.stringify((doc.content ?? [])[1]);
    expect(paragraph).toContain('"bold"');
    expect(paragraph).toContain('https://example.com/a?b=1&c=2');
    expect(JSON.stringify((doc.content ?? []).find((n) => n.type === 'codeBlock'))).toContain('const a = 1;\\nconst b = 2;');
  });
  it('imports as a valid document with its title', async () => {
    const out = await importDocument('Plan doc.docx', bytes);
    expect(out.title).toBe('Plan doc');
    expect(() => parseDocument(out.content)).not.toThrow();
  });
  it('refuses a file that is not Word', async () => {
    await expect(importDocument('a.docx', new TextEncoder().encode('not a zip at all, just text'))).rejects.toThrow(/Word/);
    await expect(importDocument('a.pdf', new Uint8Array(4))).rejects.toThrow(/Can’t import/);
  });
});

describe('plain text and names', () => {
  it('imports paragraphs and line breaks', async () => {
    const out = await importDocument('notes.txt', new TextEncoder().encode('one\nline\n\ntwo\r\n'));
    expect(out.title).toBe('notes');
    expect(JSON.parse(out.content).content).toHaveLength(2);
  });
  it('makes safe file names', () => {
    expect(exportName('a/b:c*?')).toBe('a b c');
    expect(exportName('   ')).toBe('Untitled');
  });
});

describe('the shared link address', () => {
  it('is the deployment’s HTTP site, or its own origin elsewhere', () => {
    expect(shareAddress('https://healthy-bobcat-471.convex.cloud/', 'abc')).toBe('https://healthy-bobcat-471.convex.site/share/abc');
    expect(shareAddress('http://127.0.0.1:3210', 'abc')).toBe('http://127.0.0.1:3210/share/abc');
  });
});
