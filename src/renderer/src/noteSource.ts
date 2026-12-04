// The Resources page's notes as a document source, so the Documents editor can open them. Notes live in their own table
// (convex/resources.ts), never in Documents, so a note doesn't show in the sidebar or the Documents page. The page feeds
// this the notes it already watches; the editor watches one note through it and saves through noteUpdate.
import type { DocumentRecord } from '../../shared/documentContent';
import type { DocumentSnapshot, DocumentsSource } from '../../shared/documents';
import { noteUpdate, type AgentConn, type ResourceNote } from '../../shared/agentClient';
import { t } from '../../shared/i18n';

export interface NoteSource extends DocumentsSource {
  /** Hands over the notes as they are now; whoever is watching one hears of a change, or that it is gone. */
  feed: (notes: readonly ResourceNote[]) => void;
}

type Listener = (document: DocumentRecord | null, error?: string) => void;

const EMPTY: DocumentSnapshot = { documents: [], folders: [], ready: true, error: null };
const recordOf = (n: ResourceNote): DocumentRecord => ({ _id: n._id, title: n.title, content: n.content, revision: n.revision, createdAt: n.createdAt, updatedAt: n.updatedAt });

export function noteSource(conn: AgentConn): NoteSource {
  const latest = new Map<string, DocumentRecord>(), watchers = new Map<string, Set<Listener>>();
  const tell = (id: string, record: DocumentRecord | null) => watchers.get(id)?.forEach((l) => l(record));
  const refuse = <T>(): Promise<T> => Promise.reject(new Error(t('links.noteOnly')));
  return {
    scope: 'resource-notes',
    subscribe: () => () => undefined,
    snapshot: () => EMPTY,
    watch(id, listener) {
      const set = watchers.get(id) ?? new Set<Listener>();
      set.add(listener);
      watchers.set(id, set);
      const now = latest.get(id);
      if (now) listener(now);
      return () => {
        set.delete(listener);
        if (!set.size) watchers.delete(id);
      };
    },
    feed(notes) {
      const seen = new Set<string>();
      for (const n of notes) {
        seen.add(n._id);
        const next = recordOf(n), was = latest.get(n._id);
        latest.set(n._id, next);
        if (!was || was.revision !== next.revision || was.title !== next.title || was.content !== next.content) tell(n._id, next);
      }
      for (const id of [...latest.keys()]) {
        if (seen.has(id)) continue;
        latest.delete(id);
        tell(id, null);
      }
    },
    update: (id, draft, revision) => noteUpdate(conn, id, draft, revision),
    remove: () => refuse(),
    create: () => refuse(),
    move: () => refuse(),
    arrange: () => refuse(),
    createFolder: () => refuse(),
    renameFolder: () => refuse(),
    moveFolder: () => refuse(),
    removeFolder: () => refuse(),
  };
}
