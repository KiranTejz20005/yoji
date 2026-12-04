# Plan: Tasks → Files tab (folders, uploads, resource viewer)

## Summary
Add a **Files** view to the Tasks page: a Folders section and a Files grid of cards (type icon, name, size, uploader, date, ⋮ menu), upload by button or drag-and-drop, and a built-in resource viewer (image, PDF, video, audio, text/markdown/CSV/JSON; Office and other types fall back to Open / Download). Stored in Convex file storage, scoped to All or to a project.

## User Story
As a yoji user, I want to keep documents beside my tasks and preview them without leaving yoji, so that task resources live in one place.

## Complexity: Large (~14 files, 5 locales)

## Reference (screenshot) → yoji mapping
| Reference | yoji |
|---|---|
| Tab strip Overview / Lists / Board / Timeline / Files | Existing List / Board switch gains a third **Files** segment. Overview and Timeline are NOT built. |
| Folder section with count + `+` | Flat folders (no nesting), card with count, `+` creates, ⋮ rename/delete |
| Files section with count + `+` | Grid of file cards, `+` opens picker, drop zone over the whole view |
| Card: icon, name, size, avatar, name, date, ⋮ | Same. yoji has one owner, so the uploader is the owner's profile name and photo. |
| (not shown) viewer | Full-window viewer layer with prev/next, download, open in app, rename, move, delete |

## Mandatory reading (patterns to mirror)
| File | Why |
|---|---|
| `convex/files.ts` | upload URL + type/size validation (`storableType`, `MAX_FILE_BYTES`) |
| `convex/documents.ts` (folderFields, folder CRUD) | folder name cleaning, `userQuery/userMutation` |
| `convex/favorites.test.ts` | convex-test deployment helper |
| `src/shared/uploads.ts` | `mediaTypeOf`, `fileGlyph`, `fileLabel`, `fileSize` |
| `src/renderer/src/attachFiles.tsx` | `FileTile`, `pdfThumb`, `openFile`, `readyFile` |
| `src/renderer/src/data.ts` (`uploadImage`) | upload flow to Convex storage |
| `src/renderer/src/TasksView.tsx` (header `seg`) | where the Files segment goes |
| `src/renderer/src/store.ts` | UI state shape and defaults |
| `src/main/csp.ts` | `frame-src 'none'` → PDFs render via `bridge.readPdf` + pdf.js, not an iframe |
| `src/shared/i18n/locales/*/tasks.ts` | all 5 catalogs must have identical keys |

## Design
- **Data**: new tables `fileFolders {name, createdAt}` and `projectFiles {name, storageId, type, size, folderId?, projectId?, createdAt}` with indexes `by_folder`, `by_project`. A deleted project or folder leaves its files in All (never orphan-hidden).
- **Convex** (`convex/library.ts`): `list` (files with signed URL, folders), `add` (validates size ≤ 50 MB, `storableType`, cleans the name, deletes the stored blob when refused), `renameFile`, `moveFile`, `removeFile` (also deletes the blob), `createFolder`, `renameFolder`, `removeFolder` (files move to root). All `userQuery/userMutation`.
- **Shared** (`src/shared/fileLibrary.ts`): `viewerKind`, `cleanFileName`, `searchFiles`, `sortFiles`, `folderCounts`, `uploadRefusal`, `dateLabel`. Pure, unit tested.
- **Renderer**: `FilesView.tsx` (+ css), `FileViewer.tsx` layer, `useFileLibrary` hook in `shared/agentClient`-style watch, upload queue with per-file state (3 at a time), drag-and-drop.
- **Viewer**: image (fit/zoom), video/audio native, PDF through pdf.js canvases from `bridge.readPdf`, text-like files fetched as text (size capped at 1 MB, else fallback), everything else shows tile + Open / Download.
- **Accessibility**: cards are buttons, viewer is a dialog with focus trap, Esc closes, ←/→ move.

## NOT building
Overview and Timeline tabs, nested folders, sharing or per-user ownership, versioning, Office rendering, full-text search inside files, mobile app UI.

## Tasks
1. Schema + `convex/library.ts` + convex tests.
2. `src/shared/fileLibrary.ts` + tests.
3. i18n keys in en/de/es/fr/ja.
4. Hook + upload helper in renderer.
5. `FilesView` (folders, cards, menu, empty, drop zone).
6. `FileViewer`.
7. Wire the Files segment in TasksView and `ui.filesTab` in store.
8. README / docs.
9. Validate: `tsc`, vitest, lint.

## Validation
`npx tsc --noEmit -p .`, `npx vitest run`, manual: upload PDF/image/mp4/txt/docx, drag-drop several, rename, move, delete, viewer arrows, project scoping.

## Risks
| Risk | Mitigation |
|---|---|
| CSP blocks frames | no iframes; pdf.js canvas |
| Huge uploads | 50 MB cap enforced server-side |
| Signed URLs in query churn | URL is stable per storage id; fetched per list |
