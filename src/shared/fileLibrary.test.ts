import { describe, expect, it } from 'vitest';
import { cleanFileName, cleanFolderName, folderCounts, inScope, neighbour, NAME_MAX, searchFiles, sortFiles, uploadRefusal, viewerKind } from './fileLibrary';

const f = (name: string, extra: Partial<{ size: number; createdAt: number; folderId: string; projectId: string }> = {}) => ({ _id: name, name, type: '', size: 10, createdAt: 1, ...extra });

describe('viewerKind', () => {
  it('draws what a browser can and offers the rest to the Mac', () => {
    expect(viewerKind({ name: 'a.pdf' })).toBe('pdf');
    expect(viewerKind({ name: 'a.PNG' })).toBe('image');
    expect(viewerKind({ name: 'shot', type: 'image/webp' })).toBe('image');
    expect(viewerKind({ name: 'a.heic' })).toBe('other');
    expect(viewerKind({ name: 'c.mp4' })).toBe('video');
    expect(viewerKind({ name: 'c.mov' })).toBe('video');
    expect(viewerKind({ name: 'c.avi', type: 'video/x-msvideo' })).toBe('other');
    expect(viewerKind({ name: 's.mp3' })).toBe('audio');
    expect(viewerKind({ name: 'n.md' })).toBe('text');
    expect(viewerKind({ name: 'n.json' })).toBe('text');
    expect(viewerKind({ name: 'run.py' })).toBe('text');
    expect(viewerKind({ name: 'r.docx' })).toBe('other');
    expect(viewerKind({ name: 'r.xlsx' })).toBe('other');
    expect(viewerKind({ name: 'noext' })).toBe('other');
  });
});

describe('cleanFileName', () => {
  it('keeps a plain name and strips paths, control characters and extra spaces', () => {
    expect(cleanFileName('Report.pdf')).toBe('Report.pdf');
    expect(cleanFileName('C:\\Users\\me\\Report  final.pdf')).toBe('Report final.pdf');
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('a\u0000b\n.txt')).toBe('ab.txt');
  });
  it('never comes back empty', () => {
    for (const bad of ['', '   ', '.', '..', '/']) expect(cleanFileName(bad)).toBe('Untitled');
  });
  it('shortens a long name but keeps its extension', () => {
    const out = cleanFileName(`${'x'.repeat(400)}.pdf`);
    expect(out.length).toBe(NAME_MAX);
    expect(out.endsWith('.pdf')).toBe(true);
  });
});

describe('cleanFolderName', () => {
  it('trims, collapses and falls back', () => {
    expect(cleanFolderName('  Research   &  Testing ')).toBe('Research & Testing');
    expect(cleanFolderName('   ')).toBe('Untitled folder');
    expect(cleanFolderName('y'.repeat(200)).length).toBe(80);
  });
});

describe('uploadRefusal', () => {
  it('lets ordinary files in', () => {
    expect(uploadRefusal({ name: 'a.pdf', size: 1000 })).toBeNull();
    expect(uploadRefusal({ name: 'a.docx', size: 49 * 1024 * 1024 })).toBeNull();
  });
  it('refuses an empty file, one over 50 MB, and a page or script a browser would run', () => {
    expect(uploadRefusal({ name: 'a.pdf', size: 0 })).toMatch(/empty/);
    expect(uploadRefusal({ name: 'a.mp4', size: 51 * 1024 * 1024 })).toMatch(/50 MB/);
    expect(uploadRefusal({ name: 'x.html', size: 10 })).toMatch(/can’t be/);
    expect(uploadRefusal({ name: 'x.svg', size: 10 })).not.toBeNull();
    expect(uploadRefusal({ name: 'x.js', type: 'application/javascript', size: 10 })).not.toBeNull();
  });
});

describe('sorting and searching', () => {
  const list = [f('b10.pdf', { size: 5, createdAt: 3 }), f('B2.pdf', { size: 50, createdAt: 1 }), f('a.pdf', { size: 20, createdAt: 2 })];
  it('orders by name like people read it', () => expect(sortFiles(list, 'name').map((x) => x.name)).toEqual(['a.pdf', 'B2.pdf', 'b10.pdf']));
  it('orders by date and by size, without touching the input', () => {
    expect(sortFiles(list, 'newest').map((x) => x.name)).toEqual(['b10.pdf', 'a.pdf', 'B2.pdf']);
    expect(sortFiles(list, 'oldest').map((x) => x.name)).toEqual(['B2.pdf', 'a.pdf', 'b10.pdf']);
    expect(sortFiles(list, 'size').map((x) => x.name)).toEqual(['B2.pdf', 'a.pdf', 'b10.pdf']);
    expect(list[0]!.name).toBe('b10.pdf');
  });
  it('matches every word in any case, and keeps all for nothing typed', () => {
    expect(searchFiles(list, 'PDF b').map((x) => x.name)).toEqual(['b10.pdf', 'B2.pdf']);
    expect(searchFiles(list, 'zzz')).toEqual([]);
    expect(searchFiles(list, '  ')).toHaveLength(3);
  });
});

describe('scope and folders', () => {
  const files = [f('1', { folderId: 'A', projectId: 'p1' }), f('2', { folderId: 'A', projectId: 'p2' }), f('3', { projectId: 'p1' }), f('4')];
  it('shows a folder or the top level, narrowed by project', () => {
    expect(inScope(files, { folderId: null, projectId: null }).map((x) => x._id)).toEqual(['3', '4']);
    expect(inScope(files, { folderId: null, projectId: 'p1' }).map((x) => x._id)).toEqual(['3']);
    expect(inScope(files, { folderId: 'A', projectId: null }).map((x) => x._id)).toEqual(['1', '2']);
    expect(inScope(files, { folderId: 'A', projectId: 'p2' }).map((x) => x._id)).toEqual(['2']);
  });
  it('counts what each folder holds in the project', () => {
    expect(folderCounts(files, null).get('A')).toBe(2);
    expect(folderCounts(files, 'p1').get('A')).toBe(1);
    expect(folderCounts(files, 'p9').get('A')).toBeUndefined();
  });
});

describe('neighbour', () => {
  it('steps through the list and wraps', () => {
    expect(neighbour(['a', 'b', 'c'], 'a', 1)).toBe('b');
    expect(neighbour(['a', 'b', 'c'], 'c', 1)).toBe('a');
    expect(neighbour(['a', 'b', 'c'], 'a', -1)).toBe('c');
  });
  it('has no neighbour for one file or an unknown one', () => {
    expect(neighbour(['a'], 'a', 1)).toBeNull();
    expect(neighbour(['a', 'b'], 'x', 1)).toBeNull();
  });
});
