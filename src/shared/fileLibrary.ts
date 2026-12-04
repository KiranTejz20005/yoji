// The Files tab's rules: what a file is called, which of them the viewer can draw, how the grid is searched and
// ordered, and what a folder holds. Pure, so the Mac and Convex (convex/library.ts) share one set of answers.
import { MAX_FILE_BYTES, storableType, UNSTORABLE } from './documentContent';
import { mediaTypeOf } from './uploads';

/** A file's name is kept to this many characters, extension included. */
export const NAME_MAX = 180;
/** A folder's name is kept to this many characters. */
export const FOLDER_NAME_MAX = 80;
/** Text files larger than this open in their app instead of the viewer, which reads them whole. */
export const TEXT_VIEW_MAX = 1024 * 1024;

/** What the viewer draws a file as. `other` has no preview: it offers Open and Download. */
export type ViewerKind = 'image' | 'pdf' | 'video' | 'audio' | 'text' | 'other';

const TEXT_EXT = new Set(['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'yaml', 'yml', 'log', 'ini', 'toml', 'css', 'js', 'ts', 'tsx', 'jsx', 'py', 'sh', 'swift', 'go', 'rs', 'java', 'c', 'h', 'cpp', 'sql']);
const BROWSER_IMAGES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp']);
const extOf = (name: string): string => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

/** How the viewer shows a file: by its media type, falling back to its extension. */
export function viewerKind(f: { name: string; type?: string | null }): ViewerKind {
  const type = mediaTypeOf(f);
  if (type === 'application/pdf') return 'pdf';
  if (BROWSER_IMAGES.has(type)) return 'image';
  if (type.startsWith('video/') && type !== 'video/x-msvideo') return 'video';
  if (type.startsWith('audio/')) return 'audio';
  if (type.startsWith('text/') || type === 'application/json' || type === 'application/yaml' || TEXT_EXT.has(extOf(f.name))) return 'text';
  return 'other';
}

/** A file name as it is kept: no path, no control characters, collapsed spaces, at most NAME_MAX long with its extension. */
export function cleanFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  const name = base.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (!name || name === '.' || name === '..') return 'Untitled';
  if (name.length <= NAME_MAX) return name;
  const ext = extOf(name), keep = ext && ext.length <= 10 ? `.${ext}` : '';
  return `${name.slice(0, NAME_MAX - keep.length).trimEnd()}${keep}`;
}

/** A folder name as it is kept. */
export const cleanFolderName = (raw: string): string => raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, FOLDER_NAME_MAX) || 'Untitled folder';

/** Why a file can't be added, or null. `size` is in bytes. The same words come from the Mac before it uploads and from Convex after. */
export function uploadRefusal(f: { name: string; type?: string | null; size: number }): string | null {
  if (f.size < 1) return `${cleanFileName(f.name)} is empty.`;
  if (f.size > MAX_FILE_BYTES) return `${cleanFileName(f.name)} is over 50 MB, the most a file here holds.`;
  if (!storableType(mediaTypeOf(f))) return UNSTORABLE.replace('A document can’t hold', 'Files here can’t be').replace('Zip the file to attach it.', 'Zip the file to keep it.');
  return null;
}

/** A file as the grid lists it. */
export interface LibraryFile {
  _id: string;
  name: string;
  type: string;
  size: number;
  createdAt: number;
  folderId?: string | null;
  projectId?: string | null;
}

export type FileOrder = 'newest' | 'oldest' | 'name' | 'size';

/** Files in an order. Names compare the way people read them: case-blind, with numbers by value. */
export function sortFiles<T extends Pick<LibraryFile, 'name' | 'size' | 'createdAt'>>(files: readonly T[], order: FileOrder): T[] {
  const sorted = [...files];
  if (order === 'newest') sorted.sort((a, b) => b.createdAt - a.createdAt);
  else if (order === 'oldest') sorted.sort((a, b) => a.createdAt - b.createdAt);
  else if (order === 'size') sorted.sort((a, b) => b.size - a.size);
  else sorted.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
  return sorted;
}

/** The files whose name contains every word typed, in any case. Nothing typed keeps them all. */
export function searchFiles<T extends Pick<LibraryFile, 'name'>>(files: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? files.filter((f) => words.every((w) => f.name.toLowerCase().includes(w))) : [...files];
}

/** What the grid shows: the files in this folder (null is the top level) that belong to this project (null is all of them). */
export function inScope<T extends Pick<LibraryFile, 'folderId' | 'projectId'>>(files: readonly T[], scope: { folderId: string | null; projectId: string | null }): T[] {
  return files.filter((f) => (f.folderId ?? null) === scope.folderId && (scope.projectId === null || f.projectId === scope.projectId));
}

/** How many files each folder holds, among the files of this project (null is all of them). */
export function folderCounts(files: readonly Pick<LibraryFile, 'folderId' | 'projectId'>[], projectId: string | null): Map<string, number> {
  const counts = new Map<string, number>();
  for (const f of files) if (f.folderId && (projectId === null || f.projectId === projectId)) counts.set(f.folderId, (counts.get(f.folderId) ?? 0) + 1);
  return counts;
}

/** The files the viewer steps through: its neighbours in the list it was opened from, wrapping at the ends. */
export function neighbour(ids: readonly string[], id: string, step: 1 | -1): string | null {
  const at = ids.indexOf(id);
  return at < 0 || ids.length < 2 ? null : ids[(at + step + ids.length) % ids.length]!;
}
