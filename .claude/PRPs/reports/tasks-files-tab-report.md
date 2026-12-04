# Implementation Report: Tasks → Files tab

## Summary
A Files tab on the Tasks page: folders, a file grid with upload (button and drag-and-drop), search, sort, rename, move, delete, and a built-in viewer (image, PDF, video, audio, text; Open in app / Download for the rest). Backed by Convex storage and two new tables.

## Tasks completed
| # | Task | Status |
|---|---|---|
| 1 | Schema + `convex/library.ts` + convex tests | Done (7 tests) |
| 2 | `src/shared/fileLibrary.ts` + tests | Done (14 tests) |
| 3 | i18n keys (`files.*`) in en, de, es, fr, ja | Done |
| 4 | Hook, mutations, upload queue (`agentClient.ts`, `fileUploads.ts`) | Done |
| 5 | `FilesView` + css | Done |
| 6 | `FileViewer` (pdf.js, text, media) | Done |
| 7 | Files segment in `TasksView`, `ui.filesTab`/`ui.fileOpen` in store | Done |
| 8 | README | Done |

## Validation
| Level | Result |
|---|---|
| Typecheck (node, web, convex) | Pass |
| New tests (21) | Pass |
| Updated tests | `accounts.test.ts` (name-first label), `csp.test.ts` (two new fetch users) |
| Build (`electron-vite build`) | Pass |
| Deploy to healthy-bobcat-471 | Done |
| Manual UI check in the running app | NOT done (needs your eyes) |

## Deviations
- Mutation `add` became an action + internal mutation (`keep`): a throwing mutation rolls back its own storage delete, so a refused upload would have stayed in storage. Found by the tests.
- Stored files with no content type take it from the file name (convex-test, and some clients, send none).
- Overview and Timeline tabs from the reference are not built (out of scope in the plan).

## Known, not caused by this work
Failing before this work on this Windows machine: `markdownFiles`, `agentsList`, `integrationsData` (locale date formats), `markdownDoc`, `slackSend`, and most of `scripts/*`. `firstRun*` tests fail only while a `.env` with `VITE_CONVEX_URL` exists; they pass with it unset.
