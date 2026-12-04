// The Files tab's upload queue: each picked or dropped file is checked on the Mac (the same rules Convex applies after),
// sent straight to Convex storage, then kept as a file in the current folder and project. A few go at once.
import { fileKeep, fileUploadUrl, type AgentConn } from '../../shared/agentClient';
import { cleanFileName, uploadRefusal } from '../../shared/fileLibrary';
import { mediaTypeOf } from '../../shared/uploads';
import { t } from '../../shared/i18n';
import { readyFile } from './attachFiles';
import { errorText } from './data';
import { toast } from './store';

export interface UploadJob { id: number; name: string; state: 'waiting' | 'sending' | 'failed'; error?: string }
const PARALLEL = 3;

let nextId = 1;
let jobs: UploadJob[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const patch = (id: number, p: Partial<UploadJob>) => {
  jobs = jobs.map((j) => (j.id === id ? { ...j, ...p } : j));
  emit();
};
const drop = (id: number) => {
  jobs = jobs.filter((j) => j.id !== id);
  emit();
};

export const subscribeUploads = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const getUploads = (): UploadJob[] => jobs;

/** Sends one file: refuses it on the Mac when Convex would, uploads the bytes, then keeps it. Throws the reason it couldn't. */
async function send(conn: AgentConn, picked: File, where: { folderId: string | null; projectId: string | null }): Promise<string> {
  const file = await readyFile('docs', picked).catch(() => picked);
  const type = mediaTypeOf(file), name = cleanFileName(file.name);
  const why = uploadRefusal({ name, type, size: file.size });
  if (why) throw new Error(why);
  const url = await fileUploadUrl(conn);
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': type }, body: file });
  if (!res.ok) throw new Error(t('shell.uploadFailed'));
  const { storageId } = (await res.json()) as { storageId: string };
  await fileKeep(conn, storageId, name, where);
  return name;
}

/** Uploads files into a place, PARALLEL at a time. Each one says how it went in a toast; failures stay listed until dismissed. */
export async function uploadFiles(conn: AgentConn, files: File[], where: { folderId: string | null; projectId: string | null }): Promise<void> {
  const mine = files.map((f) => ({ file: f, id: nextId++ }));
  jobs = [...jobs, ...mine.map(({ file, id }): UploadJob => ({ id, name: cleanFileName(file.name), state: 'waiting' }))];
  emit();
  const queue = [...mine];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      patch(next.id, { state: 'sending' });
      try {
        await send(conn, next.file, where);
        drop(next.id);
      } catch (e) {
        patch(next.id, { state: 'failed', error: errorText(e) });
        toast(t('files.failed', { name: cleanFileName(next.file.name), error: errorText(e) }), false, 'error');
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, mine.length) }, worker));
  const sent = mine.length - mine.filter((m) => jobs.some((j) => j.id === m.id)).length;
  if (sent === 1 && mine.length === 1) toast(t('files.uploaded', { name: cleanFileName(mine[0]!.file.name) }), false, 'success');
}

export const dismissUpload = drop;
