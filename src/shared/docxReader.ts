// A Word file (.docx) as a yoji document: headings, paragraphs, bold, italic, underline, strike, code, links, bulleted,
// numbered and task lists (nested), tables, quotes and code blocks. What a document can't hold (pictures, headers,
// comments, tracked changes) is left out, and the text around it is kept. No dependencies: the zip is read here and
// inflated with the platform's DecompressionStream.
import type { DocNode } from './documentMarkdown';
import { safeHref } from './documentRender';

// Zip ----------------------------------------------------------------------------------------------------------

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The named parts of a zip, uncompressed. Throws when the bytes aren't a zip. */
export async function unzip(bytes: Uint8Array, want: (name: string) => boolean): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('This isn’t a Word (.docx) file');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('This Word file is damaged');
    const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true), nameLength = view.getUint16(at + 28, true), extra = view.getUint16(at + 30, true), comment = view.getUint16(at + 32, true), offset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extra + comment;
    if (!want(name)) continue;
    const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
    const raw = bytes.subarray(start, start + size);
    if (method === 0) out.set(name, raw);
    else if (method === 8) out.set(name, await inflate(raw));
    else throw new Error('This Word file uses an unsupported compression');
  }
  return out;
}

// XML ----------------------------------------------------------------------------------------------------------

interface El { tag: string; attrs: Record<string, string>; kids: El[]; text: string }

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string): string => s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITY[e] ?? m));
const EMPTY: El = { tag: '', attrs: {}, kids: [], text: '' };

/** A small XML reader: elements, attributes and text; comments, declarations and CDATA wrappers are skipped. */
export function parseXml(xml: string): El {
  const root: El = { tag: '#root', attrs: {}, kids: [], text: '' };
  const stack = [root];
  const pattern = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (let m = pattern.exec(xml); m; m = pattern.exec(xml)) {
    const top = stack[stack.length - 1]!;
    if (m[1] !== undefined) top.text += m[1];
    else if (m[6] !== undefined) top.text += decode(m[6]);
    else if (m[3]) {
      if (m[2]) { if (stack.length > 1) stack.pop(); continue; }
      const attrs: Record<string, string> = {};
      for (const a of (m[4] ?? '').matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]!] = decode(a[2] ?? a[3] ?? '');
      const el: El = { tag: m[3], attrs, kids: [], text: '' };
      top.kids.push(el);
      if (!m[5]) stack.push(el);
    }
  }
  return root;
}

const child = (el: El | undefined, tag: string): El | undefined => el?.kids.find((k) => k.tag === tag);
const children = (el: El | undefined, tag: string): El[] => el?.kids.filter((k) => k.tag === tag) ?? [];
const on = (el: El | undefined): boolean => !!el && !['0', 'false', 'none'].includes((el.attrs['w:val'] ?? '').toLowerCase());

// Word → blocks ------------------------------------------------------------------------------------------------

interface Part { text?: string; break?: true; marks: { type: string; attrs?: Record<string, unknown> }[] }
interface Item { level: number; kind: 'bullet' | 'ordered' | 'task'; checked: boolean; inline: DocNode[] }

const MAX_LEVEL = 8;
const BLOCKS_IN_CELL = ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'blockquote', 'codeBlock', 'table'];

function mergeText(parts: Part[]): DocNode[] {
  const out: DocNode[] = [];
  for (const part of parts) {
    if (part.break) { out.push({ type: 'hardBreak' }); continue; }
    if (!part.text) continue;
    const marks = part.marks.map((m) => (m.attrs ? m : { type: m.type }));
    const last = out[out.length - 1];
    if (last && last.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(marks)) last.text += part.text;
    else out.push({ type: 'text', text: part.text, ...(marks.length ? { marks } : {}) });
  }
  return out;
}

const plain = (nodes: DocNode[]): DocNode[] => nodes.map((n) => (n.type === 'text' ? { type: 'text', text: n.text } : n));

class Reader {
  styles = new Map<string, string>();
  links = new Map<string, string>();
  numbering = new Map<string, 'bullet' | 'ordered'>();
  title: string | null = null;

  constructor(styles: El | null, rels: El | null, numbering: El | null) {
    for (const s of children(styles?.kids[0], 'w:style')) {
      const name = child(s, 'w:name')?.attrs['w:val'];
      if (s.attrs['w:styleId'] && name) this.styles.set(s.attrs['w:styleId'], name.toLowerCase());
    }
    for (const r of children(rels?.kids[0], 'Relationship')) if (r.attrs.Id && r.attrs.Target && r.attrs.TargetMode === 'External') this.links.set(r.attrs.Id, r.attrs.Target);
    const root = numbering?.kids[0], abstract = new Map<string, Map<string, string>>();
    for (const a of children(root, 'w:abstractNum')) {
      const levels = new Map<string, string>();
      for (const l of children(a, 'w:lvl')) levels.set(l.attrs['w:ilvl'] ?? '0', child(l, 'w:numFmt')?.attrs['w:val'] ?? 'bullet');
      abstract.set(a.attrs['w:abstractNumId'] ?? '', levels);
    }
    for (const n of children(root, 'w:num')) {
      const levels = abstract.get(child(n, 'w:abstractNumId')?.attrs['w:val'] ?? '');
      for (let l = 0; l <= MAX_LEVEL; l++) this.numbering.set(`${n.attrs['w:numId']}:${l}`, (levels?.get(String(l)) ?? 'bullet') === 'bullet' ? 'bullet' : 'ordered');
    }
  }

  runs(el: El): DocNode[] {
    const parts: Part[] = [];
    const walk = (node: El, href: string | null) => {
      for (const k of node.kids) {
        if (k.tag === 'w:hyperlink') { walk(k, safeHref(this.links.get(k.attrs['r:id'] ?? '')) ?? href); continue; }
        if (['w:ins', 'w:smartTag', 'w:sdt', 'w:sdtContent'].includes(k.tag)) { walk(k, href); continue; }
        if (k.tag !== 'w:r') continue;
        const props = child(k, 'w:rPr'), marks: Part['marks'] = [];
        if (props) {
          const font = child(props, 'w:rFonts')?.attrs['w:ascii'] ?? '';
          if (on(child(props, 'w:b'))) marks.push({ type: 'bold' });
          if (on(child(props, 'w:i'))) marks.push({ type: 'italic' });
          if (on(child(props, 'w:strike'))) marks.push({ type: 'strike' });
          if (on(child(props, 'w:u'))) marks.push({ type: 'underline' });
          if (/^(consolas|courier|menlo|monaco|source code)/i.test(font)) marks.push({ type: 'code' });
        }
        if (href) marks.push({ type: 'link', attrs: { href } });
        for (const piece of k.kids) {
          if (piece.tag === 'w:t') parts.push({ text: piece.text, marks });
          else if (piece.tag === 'w:tab') parts.push({ text: '    ', marks });
          else if (piece.tag === 'w:br' && piece.attrs['w:type'] !== 'page') parts.push({ break: true, marks });
        }
      }
    };
    walk(el, null);
    return mergeText(parts);
  }

  styleOf(p: El): string {
    const id = child(child(p, 'w:pPr'), 'w:pStyle')?.attrs['w:val'] ?? '';
    return (this.styles.get(id) ?? id).toLowerCase();
  }

  blocks(parent: El): DocNode[] {
    const out: DocNode[] = [];
    let list: Item[] = [], code: string[] | null = null, quote: DocNode[] | null = null;
    const flush = () => {
      for (let i = 0; i < list.length;) { const [node, next] = this.list(list, i, list[i]!.level); out.push(node); i = next; }
      list = [];
      if (code) { const text = code.join('\n'); out.push({ type: 'codeBlock', ...(text ? { content: [{ type: 'text', text }] } : {}) }); code = null; }
      if (quote) { out.push({ type: 'blockquote', content: quote }); quote = null; }
    };
    for (const el of parent.kids) {
      if (el.tag === 'w:tbl') { flush(); const table = this.table(el); if (table) out.push(table); continue; }
      if (el.tag === 'w:sdt') { flush(); out.push(...this.blocks(child(el, 'w:sdtContent') ?? el)); continue; }
      if (el.tag !== 'w:p') continue;
      const style = this.styleOf(el), inline = this.runs(el), num = child(child(el, 'w:pPr'), 'w:numPr');
      const numId = child(num, 'w:numId')?.attrs['w:val'], level = Math.min(MAX_LEVEL, Number(child(num, 'w:ilvl')?.attrs['w:val'] ?? 0) || 0);
      const isList = !!num && !!numId && numId !== '0';
      if (style === 'code' && !isList) { if (!code) { flush(); code = []; } code.push(inline.map((n) => n.text ?? '').join('')); continue; }
      if (style === 'quote' && !isList) { if (!quote) { flush(); quote = []; } quote.push(inline.length ? { type: 'paragraph', content: inline } : { type: 'paragraph' }); continue; }
      if (style === 'title') {
        flush();
        const text = inline.map((n) => n.text ?? '').join('').trim();
        if (text && this.title === null && !out.length) this.title = text;
        else if (inline.length) out.push({ type: 'heading', attrs: { level: 1 }, content: plain(inline) });
        continue;
      }
      const heading = /^(?:heading|überschrift|título|titre)\s*(\d)/.exec(style);
      if (heading && !isList) { flush(); if (inline.length) out.push({ type: 'heading', attrs: { level: Math.min(3, Math.max(1, Number(heading[1]))) }, content: plain(inline) }); continue; }
      if (isList) {
        if (quote || code) flush();
        const first = inline[0], glyph = first?.type === 'text' ? /^([☐☑☒])\s?/.exec(first.text ?? '') : null;
        const stripped = glyph ? inline.map((n, i) => (i === 0 ? { ...n, text: (n.text ?? '').slice(glyph[0].length) } : n)).filter((n) => n.type !== 'text' || n.text) : inline;
        list.push({ level, kind: glyph ? 'task' : this.numbering.get(`${numId}:${level}`) ?? 'bullet', checked: glyph?.[1] === '☑', inline: stripped });
        continue;
      }
      flush();
      if (!inline.length && child(child(child(el, 'w:pPr'), 'w:pBdr'), 'w:bottom')) { out.push({ type: 'horizontalRule' }); continue; }
      out.push(inline.length ? { type: 'paragraph', content: inline } : { type: 'paragraph' });
    }
    flush();
    return out;
  }

  /** One list at `level` from `items[from]`, nested lists inside their item; the node and where the next item starts. */
  list(items: Item[], from: number, level: number): [DocNode, number] {
    const kind = items[from]!.kind, type = kind === 'ordered' ? 'orderedList' : kind === 'task' ? 'taskList' : 'bulletList';
    const entries: DocNode[] = [];
    let i = from;
    while (i < items.length && items[i]!.level >= level) {
      const item = items[i]!;
      if (item.level === level) {
        if (item.kind !== kind) break;
        const paragraph: DocNode = item.inline.length ? { type: 'paragraph', content: item.inline } : { type: 'paragraph' };
        entries.push({ type: kind === 'task' ? 'taskItem' : 'listItem', ...(kind === 'task' ? { attrs: { checked: item.checked } } : {}), content: [paragraph] });
        i++;
      } else {
        const [nested, next] = this.list(items, i, item.level);
        if (!entries.length) entries.push({ type: kind === 'task' ? 'taskItem' : 'listItem', content: [{ type: 'paragraph' }] });
        entries[entries.length - 1]!.content!.push(nested);
        i = next;
      }
    }
    return [{ type, content: entries }, i];
  }

  table(el: El): DocNode | null {
    const rows = children(el, 'w:tr').map((tr, ri): DocNode | null => {
      const header = ri === 0 && !!child(child(tr, 'w:trPr'), 'w:tblHeader');
      const cells = children(tr, 'w:tc').map((tc): DocNode => {
        const span = Number(child(child(tc, 'w:tcPr'), 'w:gridSpan')?.attrs['w:val'] ?? 1) || 1;
        const content = this.blocks(tc).filter((b) => BLOCKS_IN_CELL.includes(b.type));
        return { type: header ? 'tableHeader' : 'tableCell', attrs: { colspan: Math.min(Math.max(span, 1), 50), rowspan: 1, colwidth: null }, content: content.length ? content : [{ type: 'paragraph' }] };
      });
      return cells.length ? { type: 'tableRow', content: cells } : null;
    }).filter((r): r is DocNode => !!r);
    return rows.length ? { type: 'table', content: rows } : null;
  }
}

/** A Word file as a document: its title (the Title paragraph, if any) and its blocks. Throws when it isn't a readable .docx. */
export async function readDocx(bytes: Uint8Array): Promise<{ title: string | null; doc: DocNode }> {
  const parts = await unzip(bytes, (name) => ['word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels'].includes(name));
  const main = parts.get('word/document.xml');
  if (!main) throw new Error('This isn’t a Word (.docx) file');
  const xml = (name: string) => { const part = parts.get(name); return part ? parseXml(new TextDecoder().decode(part)) : null; };
  const body = child(child(parseXml(new TextDecoder().decode(main)), 'w:document') ?? EMPTY, 'w:body');
  if (!body) throw new Error('This Word file has no text');
  const reader = new Reader(xml('word/styles.xml'), xml('word/_rels/document.xml.rels'), xml('word/numbering.xml'));
  const content = reader.blocks(body);
  return { title: reader.title, doc: { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] } };
}
