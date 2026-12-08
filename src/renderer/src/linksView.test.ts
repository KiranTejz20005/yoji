// @vitest-environment jsdom
// The Resources page draws with notes in it and opens a note's panel without throwing (there is no error boundary: a throw blanks the app).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUI } from './store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = () => undefined;

const note = { _id: 'n1', folder: 'other', title: 'Untitled note', body: '', content: '{"type":"doc","content":[{"type":"paragraph"}]}', revision: 0, createdAt: 1, updatedAt: 1 };
const link = { _id: 'l1', url: 'https://github.com/a/b', title: 'a/b', category: 'build', createdAt: 2, icon: null, description: null, checked: true };
const file = { _id: 'f1', folder: 'other', name: 'Brief.pdf', type: 'application/pdf', size: 10, createdAt: 3, folderId: null, projectId: null, url: 'https://x/y' };
const meta = [{ _id: 'm1', kind: 'file', itemId: 'f1', tags: ['pdf', 'week-1'], status: 'doing', percent: 40 }, { _id: 'm2', kind: 'note', itemId: 'n1', tags: ['pdf'], status: 'todo', percent: 0 }];
const comment = { _id: 'c1', kind: 'note', itemId: 'n1', text: 'hello', createdAt: 4, editedAt: null };

vi.mock('./data', async (orig) => ({ ...(await orig<typeof import('./data')>()), useAgentConn: () => ({ client: {} }) }));
vi.mock('./layers/SettingsIntegrations', () => ({ ConfirmDisconnect: () => null }));
vi.mock('./Documents', () => ({ DocumentSheet: ({ id, crumbs }: { id: string; crumbs: (t: string) => unknown }) => createElement('div', { className: 'doc-sheet', 'data-id': id }, crumbs('Untitled note') as never) }));
vi.mock('../../shared/agentClient', async (orig) => {
  const real = await orig<typeof import('../../shared/agentClient')>();
  const ok = () => Promise.resolve(undefined);
  return {
    ...real,
    useLinkLibrary: () => [link],
    useLinkFolders: () => [],
    useResourceFiles: () => [file],
    useResourceNotes: () => [note],
    useResourceComments: () => [comment],
    useResourceMeta: () => meta,
    linksRefresh: ok, noteSave: ok, noteCreate: () => Promise.resolve('n1'), commentAdd: ok, commentEdit: ok, commentRemove: ok, linksAdd: ok,
  };
});

afterEach(() => {
  document.body.innerHTML = '';
  setUI({ resourceFolder: null, resourceView: null });
});

async function mount() {
  const { LinksView } = await import('./LinksView');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(LinksView)));
  return { host, root };
}
const click = (el: Element | null | undefined) => act(async () => void el?.dispatchEvent(new MouseEvent('click', { bubbles: true })));

describe('Resources page', () => {
  it('opens a folder holding a link, a file and a note, then each one’s panel', async () => {
    const { host } = await mount();
    expect(host.textContent).toContain('Build & Code');
    await click([...host.querySelectorAll('.lk-folder-main')].find((b) => b.textContent?.includes('Everything else')));
    expect(host.querySelector('.lk-card.note')).toBeTruthy();
    expect(host.querySelector('.lk-card.file')).toBeTruthy();
    expect(host.querySelector('.lk-card.file .lk-prog')?.textContent).toBe('40%');
    expect([...host.querySelectorAll('.lk-card.file .lk-tag')].map((t) => t.textContent)).toEqual(['#pdf', '#week-1']);
    expect(host.querySelector('.lk-card.note .lk-prog')).toBeNull();
    expect([...host.querySelectorAll('.lk-tagbar .lk-tag')].map((t) => t.textContent)).toEqual(['#pdf', '#week-1']);
    await click(host.querySelector('.lk-card.note .lk-main'));
    expect(host.querySelector('.lk-panel')).toBeNull();
    expect(host.querySelector('.lk-sheet-scrim .lk-note-sheet .doc-sheet')).toBeTruthy();
    expect(host.querySelector('.lk-sheet-scrim .lk-sheet')).toBeNull();
    expect(host.querySelector('.lk-sheet-side')?.textContent).toContain('hello');
    expect(host.querySelector('.lk-sheet-side .lk-meta')).toBeTruthy();
    await click(host.querySelector('.lk-sheet-side header [aria-label="Close"]'));
    expect(host.querySelector('.lk-sheet-scrim')).toBeNull();
    await click(host.querySelector('.lk-card.file .lk-chat'));
    expect(host.querySelector('.lk-panel')).toBeTruthy();
    expect((host.querySelector('.lk-panel .lk-range') as HTMLInputElement).value).toBe('40');
    expect([...host.querySelectorAll('.lk-panel .lk-seg button')].map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['Not started', 'false'], ['In progress', 'true'], ['Done', 'false']]);
    await click(host.querySelector('.lk-panel .lk-tag-t'));
    expect(host.querySelector('.lk-panel')).toBeNull();
    expect((host.querySelector('.fl-search input') as HTMLInputElement).value).toBe('pdf');
    await click(host.querySelector('.lk-card.file .lk-chat'));
    expect(host.querySelector('.lk-panel')).toBeTruthy();
    await click(host.querySelector('.lk-card.file .lk-main'));
    expect(host.querySelector('.fl-viewer .fv-card')).toBeTruthy();
    await click(host.querySelector('.fv-bar .btn.icon'));
    expect(host.querySelector('.fl-viewer')).toBeNull();
    await click(host.querySelector('.lk-card.file .lk-main'));
    expect(host.querySelector('.fl-viewer .fv-card')).toBeTruthy();
    await act(async () => void host.querySelector('.fl-viewer')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    expect(host.querySelector('.fl-viewer')).toBeNull();
    await click(host.querySelector('.lk-card.file .lk-main'));
    expect(host.querySelector('.fl-viewer .fv-card')).toBeTruthy();
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(host.querySelector('.fl-viewer')).toBeNull();
  });

  it('opens the document editor from New note, over the page', async () => {
    const { host } = await mount();
    const button = [...host.querySelectorAll('.lk-bar .btn')].find((b) => b.textContent?.includes('New note'));
    expect(button).toBeTruthy();
    await click(button);
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(host.querySelector('.lk-sheet-scrim .lk-note-sheet .doc-sheet')).toBeTruthy();
    expect(host.querySelector('.lk-sheet-scrim')?.getAttribute('style')).toContain('--fc');
    expect(host.querySelector('.lk-panel')).toBeNull();
  });

  it('keeps folder art sheet and file viewer styles free of global class collisions', () => {
    const linksCss = readFileSync(resolve(import.meta.dirname, 'LinksView.css'), 'utf8');
    const filesCss = readFileSync(resolve(import.meta.dirname, 'FilesView.css'), 'utf8');
    const stylesCss = readFileSync(resolve(import.meta.dirname, 'styles.css'), 'utf8');
    expect(linksCss).toContain('.lk-art .lk-sheet{');
    expect(linksCss).not.toMatch(/(?:^|\n)\.lk-sheet\{/);
    expect(linksCss).toMatch(/\.lk-note-sheet\{[^}]*flex:1;min-width:0;min-height:0;display:flex/);
    expect(filesCss).toMatch(/\.fl-viewer\{[^}]*position:fixed;inset:0/);
    expect(filesCss).toContain('.split.on .split-pane .fl-viewer{position:absolute;inset:0');
    expect(linksCss).toContain('.split.on .split-pane .lk-sheet-scrim{position:absolute;inset:0');
    expect(filesCss).not.toMatch(/(?:^|\n)\.fv\{/);
    expect(stylesCss).not.toMatch(/(?:^|\n)\.fv\{/);
    expect(stylesCss).toContain('.fchip .fv{');
  });
});
