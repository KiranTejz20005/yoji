// A plain chat row's menu on the Mac (Agents.tsx plainChatMenu) and the ··· button every Agents row shows on hover,
// which opens the same menu a right-click or a two-finger click does.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Captain } from '../../shared/captains';
import type { PlainPanelChat } from '../../shared/agentsPanel';

vi.hoisted(() => {
  const saved = new Map<string, string>();
  globalThis.localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) } as Storage;
});
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useSyncExternalStore: (subscribe: () => () => void, get: () => unknown) => react.useSyncExternalStore(subscribe, get, get) };
});

const { plainChatMenu } = await import('./Agents');
const { AgentRow, ChatRow } = await import('./AgentsBeta');
const { CaptainRow } = await import('./Captains');
const { addFavorite, reloadFavorites } = await import('./favorites');

const plain = (more: Partial<PlainPanelChat> = {}): PlainPanelChat => ({ _id: 'p1', title: 'Snow shovels', updatedAt: 0, working: false, repliedAt: 10, readAt: 20, ...more });
const act = () => ({ rename: vi.fn(), read: vi.fn(), archive: vi.fn(), remove: vi.fn() });
const labels = (c: PlainPanelChat) => plainChatMenu(c, act()).map((s) => s.map((a) => a.label));
const captain: Captain = { id: 'cap1', name: 'Halcyon', color: '#AE69B1', avatar: { emoji: '🎬' }, status: 'idle', needsYou: false, crewNeedsYou: 0, crewCount: 2, unread: false, lastActivityAt: 0 };
const row = { on: false, tab: false, menu: false, now: 0, onPick: () => undefined, onMenu: () => undefined };

describe('a plain chat row’s menu', () => {
  it('holds Rename, Mark as unread, Archive, Copy link, Add to Favorites and Delete, with the keys that do the same', () => {
    expect(labels(plain())).toEqual([['Rename', 'Mark as unread', 'Archive'], ['Copy link'], ['Add to Favorites'], ['Delete']]);
    expect(Object.fromEntries(plainChatMenu(plain(), act()).flat().map((a) => [a.label, a.keys.join('')]))).toEqual({ Rename: 'R', 'Mark as unread': 'U', Archive: 'E', 'Copy link': 'L', 'Add to Favorites': '', Delete: '' });
  });

  it('says what each action does for this chat: Mark as read on an unread or failed reply, Move out of Archived, Remove from Favorites', () => {
    expect(labels(plain({ readAt: 5 }))[0]).toContain('Mark as read');
    expect(labels(plain({ readAt: 5, failed: true }))[0]).toContain('Mark as read');
    expect(labels(plain({ archived: true }))[0]).toContain('Move out of Archived');
    reloadFavorites();
    addFavorite('plain:p1');
    expect(labels(plain())[2]).toEqual(['Remove from Favorites']);
  });

  it('has nothing to mark until the chat has a reply', () => {
    expect(labels(plain({ repliedAt: undefined }))[0]).toEqual(['Rename', 'Archive']);
  });

  it('runs each action on its chat, and draws Delete in red', () => {
    const a = act(), c = plain(), items = plainChatMenu(c, a).flat(), item = (label: string) => items.find((x) => x.label === label)!;
    for (const [label, fn] of [['Rename', a.rename], ['Mark as unread', a.read], ['Archive', a.archive], ['Delete', a.remove]] as const) {
      item(label).run();
      expect(fn).toHaveBeenCalledWith(c);
    }
    expect(item('Delete').danger).toBe(true);
    expect(items.filter((x) => x.danger).map((x) => x.label)).toEqual(['Delete']);
  });
});

describe('the ··· button on Agents rows', () => {
  it('is on every chat, Captain and agent row, including archived ones', () => {
    const more = (html: string) => (html.match(/class="ag-more"/g) ?? []).length;
    expect(more(renderToStaticMarkup(createElement(ChatRow, { ...row, id: 'plain:p1', title: 'Snow shovels', at: 0, unread: false, source: 'model' })))).toBe(1);
    expect(more(renderToStaticMarkup(createElement(ChatRow, { ...row, id: 'plain:p1', title: 'Snow shovels', at: 0, unread: false, source: 'model', dim: true })))).toBe(1);
    expect(more(renderToStaticMarkup(createElement(CaptainRow, { ...row, c: captain })))).toBe(1);
    expect(more(renderToStaticMarkup(createElement(AgentRow, { ...row, c: captain })))).toBe(1);
  });

  it('gives way to a name field while the chat is renamed', () => {
    const html = renderToStaticMarkup(createElement(ChatRow, { ...row, id: 'plain:p1', title: 'Snow shovels', at: 0, unread: false, source: 'model', rename: () => undefined }));
    expect(html).toContain('class="ibx-author ag-rename"');
    expect(html).toContain('value="Snow shovels"');
    expect(html).not.toContain('ag-more');
  });
});
