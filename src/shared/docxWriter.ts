// A document as a Word file (.docx): headings, lists (bulleted, numbered, tasks, nested), tables, quotes, code, links
// and inline formatting, in Word's own styles so it edits like any Word document. A .docx is a zip of XML parts; the
// zip here stores them uncompressed, so there is nothing to install and it runs in the app and in Convex alike.
// Pictures become a link to the picture (the file never fetches anything).
import type { DocNode } from './documentMarkdown';
import { parseContent, safeHref } from './documentRender';

const enc = new TextEncoder();
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const attrs = (n: DocNode): Record<string, unknown> => n.attrs ?? {};
const kids = (n: DocNode): DocNode[] => n.content ?? [];

// Zip ----------------------------------------------------------------------------------------------------------

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  return table;
})();
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Stored (uncompressed) zip of `files`, in order. */
export function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  const DOS_TIME = 0, DOS_DATE = ((2024 - 1980) << 9) | (1 << 5) | 1;
  for (const { name, data } of files) {
    const nameBytes = enc.encode(name), crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 0, true);
    local.setUint16(10, DOS_TIME, true); local.setUint16(12, DOS_DATE, true); local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, nameBytes.length, true); local.setUint16(28, 0, true);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); entry.setUint16(6, 20, true); entry.setUint16(8, 0x0800, true); entry.setUint16(10, 0, true);
    entry.setUint16(12, DOS_TIME, true); entry.setUint16(14, DOS_DATE, true); entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true); entry.setUint32(24, data.length, true); entry.setUint16(28, nameBytes.length, true);
    entry.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    central.push(new Uint8Array(entry.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const centralSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

// Document XML -------------------------------------------------------------------------------------------------

interface Context { links: string[]; orderedLists: number }

function runProps(marks: DocNode['marks'], link: boolean): string {
  const types = new Set((marks ?? []).map((m) => m.type));
  return [
    link ? '<w:rStyle w:val="Hyperlink"/>' : '',
    types.has('code') ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : '',
    types.has('bold') ? '<w:b/>' : '', types.has('italic') ? '<w:i/>' : '', types.has('strike') ? '<w:strike/>' : '',
    types.has('underline') ? '<w:u w:val="single"/>' : '',
    types.has('code') ? '<w:shd w:val="clear" w:color="auto" w:fill="F3F3F5"/>' : '',
  ].join('');
}

const textRun = (text: string, props = ''): string => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;

function inlineXml(node: DocNode, ctx: Context, extra = ''): string {
  if (node.type === 'hardBreak') return '<w:r><w:br/></w:r>';
  if (node.type === 'taskMention') return textRun('Task', `${extra}<w:i/>`);
  if (node.type !== 'text') return '';
  const link = (node.marks ?? []).find((m) => m.type === 'link'), href = link ? safeHref(link.attrs?.href) : null;
  const run = textRun(node.text ?? '', extra + runProps(node.marks, !!href));
  if (!href) return run;
  ctx.links.push(href);
  return `<w:hyperlink r:id="rIdL${ctx.links.length}" w:history="1">${run}</w:hyperlink>`;
}

const inlinesXml = (node: DocNode, ctx: Context, extra = ''): string => kids(node).map((c) => inlineXml(c, ctx, extra)).join('');

const para = (style: string | null, body: string, extra = ''): string => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr>${body}</w:p>`;

function linkParagraph(label: string, href: string | null, ctx: Context): string {
  if (!href) return para(null, textRun(label));
  ctx.links.push(href);
  return para(null, `<w:hyperlink r:id="rIdL${ctx.links.length}" w:history="1">${textRun(label, '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>`);
}

function listXml(node: DocNode, level: number, parent: number, ctx: Context): string {
  const out: string[] = [];
  const own = node.type === 'orderedList' ? ++ctx.orderedLists + 1 : node.type === 'bulletList' || node.type === 'taskList' ? 1 : parent;
  for (const item of kids(node)) {
    let first = true;
    for (const child of kids(item)) {
      if (['bulletList', 'orderedList', 'taskList'].includes(child.type)) { out.push(listXml(child, level + 1, own, ctx)); continue; }
      if (child.type === 'paragraph' && first) {
        const lead = node.type === 'taskList' ? textRun(attrs(item).checked ? '☑ ' : '☐ ') : '';
        out.push(para('ListParagraph', lead + inlinesXml(child, ctx), `<w:numPr><w:ilvl w:val="${Math.min(level, 8)}"/><w:numId w:val="${own}"/></w:numPr>`));
        first = false;
      } else out.push(blockXml(child, ctx, level + 1));
    }
  }
  return out.join('');
}

function tableXml(node: DocNode, ctx: Context): string {
  const rows = kids(node);
  const spanOf = (c: DocNode) => (typeof attrs(c).colspan === 'number' && (attrs(c).colspan as number) > 1 ? (attrs(c).colspan as number) : 1);
  const cols = Math.max(1, ...rows.map((r) => kids(r).reduce((n, c) => n + spanOf(c), 0)));
  const grid = Array.from({ length: cols }, () => `<w:gridCol w:w="${Math.floor(9000 / cols)}"/>`).join('');
  const body = rows.map((row, ri) => `<w:tr>${ri === 0 && kids(row).every((c) => c.type === 'tableHeader') ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${kids(row).map((cell) => {
    const header = cell.type === 'tableHeader', span = spanOf(cell);
    const content = kids(cell).map((b) => (b.type === 'paragraph' ? para(null, inlinesXml(b, ctx, header ? '<w:b/>' : ''), '<w:spacing w:after="0"/>') : blockXml(b, ctx))).join('') || para(null, '');
    return `<w:tc><w:tcPr><w:tcW w:w="${Math.floor(9000 / cols) * span}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}${header ? '<w:shd w:val="clear" w:color="auto" w:fill="F3F3F5"/>' : ''}</w:tcPr>${content}</w:tc>`;
  }).join('')}</w:tr>`).join('');
  const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="D6D6DB"/>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="110" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl>${para(null, '')}`;
}

function blockXml(node: DocNode, ctx: Context, level = 0): string {
  const a = attrs(node);
  switch (node.type) {
    case 'paragraph': return para(level ? 'ListParagraph' : null, inlinesXml(node, ctx), level ? `<w:ind w:left="${360 * level + 360}"/>` : '');
    case 'heading': return para(`Heading${a.level === 1 || a.level === 2 || a.level === 3 ? a.level : 2}`, inlinesXml(node, ctx));
    case 'bulletList': case 'orderedList': case 'taskList': return listXml(node, 0, 1, ctx);
    case 'blockquote': return kids(node).map((b) => (b.type === 'paragraph' ? para('Quote', inlinesXml(b, ctx)) : blockXml(b, ctx))).join('');
    case 'codeBlock': return kids(node).map((c) => c.text ?? '').join('').split('\n').map((line) => para('Code', textRun(line, '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>'))).join('');
    case 'horizontalRule': return para(null, '', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D6D6DB"/></w:pBdr>');
    case 'image': { const src = typeof a.src === 'string' && /^https:\/\//.test(a.src) ? a.src : null; return linkParagraph(`Image${a.alt ? `: ${String(a.alt)}` : ''}`, src, ctx); }
    case 'fileAttachment': { const src = typeof a.src === 'string' && /^https:\/\//.test(a.src) ? a.src : null; return linkParagraph(String(a.name ?? 'File'), src, ctx); }
    case 'pageLink': return para(null, textRun(String(a.title || 'Untitled'), '<w:i/>'));
    case 'table': return tableXml(node, ctx);
    default: return '';
  }
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function style(id: string, name: string, body: string, kind = 'paragraph', extra = ''): string {
  return `<w:style w:type="${kind}" w:styleId="${id}"${id === 'Normal' ? ' w:default="1"' : ''}><w:name w:val="${name}"/>${extra}${body}</w:style>`;
}

const STYLES = `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>${[
  style('Normal', 'Normal', ''),
  style('Title', 'Title', '<w:pPr><w:spacing w:before="0" w:after="200"/></w:pPr><w:rPr><w:b/><w:sz w:val="56"/><w:szCs w:val="56"/></w:rPr>', 'paragraph', '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>'),
  style('Heading1', 'heading 1', '<w:pPr><w:keepNext/><w:spacing w:before="480" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr>', 'paragraph', '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>'),
  style('Heading2', 'heading 2', '<w:pPr><w:keepNext/><w:spacing w:before="400" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr>', 'paragraph', '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>'),
  style('Heading3', 'heading 3', '<w:pPr><w:keepNext/><w:spacing w:before="320" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr>', 'paragraph', '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>'),
  style('ListParagraph', 'List Paragraph', '<w:pPr><w:spacing w:after="60"/></w:pPr>', 'paragraph', '<w:basedOn w:val="Normal"/>'),
  style('Quote', 'Quote', '<w:pPr><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="C9C9CF"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr><w:color w:val="44464D"/></w:rPr>', 'paragraph', '<w:basedOn w:val="Normal"/>'),
  style('Code', 'Code', '<w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F3F5"/><w:spacing w:after="0" w:line="260" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/></w:rPr>', 'paragraph', '<w:basedOn w:val="Normal"/>'),
  style('Hyperlink', 'Hyperlink', '<w:rPr><w:color w:val="B32FB4"/><w:u w:val="single"/></w:rPr>', 'character'),
].join('')}</w:styles>`;

function numbering(ordered: number): string {
  const level = (i: number, fmt: string, text: string) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${360 * (i + 1)}" w:hanging="260"/></w:pPr></w:lvl>`;
  const bullets = ['•', '◦', '▪'];
  const abstract1 = `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, i) => level(i, 'bullet', bullets[i % 3]!)).join('')}</w:abstractNum>`;
  const abstract2 = `<w:abstractNum w:abstractNumId="2"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, i) => level(i, i % 3 === 0 ? 'decimal' : i % 3 === 1 ? 'lowerLetter' : 'lowerRoman', `%${i + 1}.`)).join('')}</w:abstractNum>`;
  const nums = ['<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>', ...Array.from({ length: ordered }, (_, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="2"/>${Array.from({ length: 9 }, (_, l) => `<w:lvlOverride w:ilvl="${l}"><w:startOverride w:val="1"/></w:lvlOverride>`).join('')}</w:num>`)];
  return `${HEAD}<w:numbering ${NS}>${abstract1}${abstract2}${nums.join('')}</w:numbering>`;
}

/** The document as the bytes of a .docx file. */
export function documentDocx(title: string, content: string): Uint8Array {
  const ctx: Context = { links: [], orderedLists: 0 };
  const body = kids(parseContent(content)).map((b) => blockXml(b, ctx)).join('');
  const document = `${HEAD}<w:document ${NS}><w:body>${para('Title', textRun(title.trim() || 'Untitled'))}${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1304" w:bottom="1440" w:left="1304" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const rels = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdN" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${ctx.links.map((href, i) => `<Relationship Id="rIdL${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(href)}" TargetMode="External"/>`).join('')}</Relationships>`;
  const types = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`;
  const root = `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  return zipStore([
    { name: '[Content_Types].xml', data: enc.encode(types) },
    { name: '_rels/.rels', data: enc.encode(root) },
    { name: 'word/document.xml', data: enc.encode(document) },
    { name: 'word/styles.xml', data: enc.encode(STYLES) },
    { name: 'word/numbering.xml', data: enc.encode(numbering(ctx.orderedLists)) },
    { name: 'word/_rels/document.xml.rels', data: enc.encode(rels) },
  ]);
}

export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
