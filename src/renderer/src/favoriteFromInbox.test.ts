// @vitest-environment jsdom
// A favorite opens from a page a notification brought you to: with the whole Mac window mounted on a live fake backend,
// clicking a Slack notification while a favorite is on screen shows that message in Inbox, and the tab you're on
// becomes Inbox too. A click on the favorite you were just reading then opens it again, as does Agents in the sidebar.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Captain } from '../../shared/captains';

vi.hoisted(() => {
  globalThis.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof matchMedia;
});

/** A backend that answers each live query from \`set\`, as Convex does. */
const backend = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  const views = new Map<string, unknown>();
  const source = new Proxy({} as Record<string, unknown>, {
    get(_target, key: string) {
      if (key === 'then') return undefined;
      if (key === 'peek') return (name: string) => data.get(name);
      if (key === 'watch') return (name: string, _args: unknown, push: (value: unknown, error: string | null) => void) => {
        if (data.has(name)) queueMicrotask(() => push(data.get(name), null));
        return () => undefined;
      };
      if (key === 'captain') return (id: string) => Promise.resolve(views.get(id));
      return () => Promise.resolve(null);
    },
  });
  return { data, source, views };
});

vi.mock('../../shared/integrations', async (original) => ({
  ...(await original<typeof import('../../shared/integrations')>()),
  useIntegrationsSourceFor: () => backend.source,
  getIntegrationsSource: () => backend.source,
}));
vi.mock('../../shared/agentClient', async (original) => ({
  ...(await original<typeof import('../../shared/agentClient')>()),
  useAgentChats: () => [],
  useAgentMessages: () => [],
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  Object.defineProperty(document, 'fonts', { value: new EventTarget(), configurable: true });
  globalThis.requestIdleCallback ??= ((run: () => void) => setTimeout(run, 0)) as unknown as typeof requestIdleCallback;
  globalThis.cancelIdleCallback ??= ((id: number) => clearTimeout(id)) as unknown as typeof cancelIdleCallback;
  Element.prototype.scrollIntoView ??= () => undefined;
  Element.prototype.animate ??= (() => ({ cancel() {}, finished: Promise.resolve() })) as unknown as typeof Element.prototype.animate;
});

const captain = (id: string, name: string, lastActivityAt: number): Captain => ({ id, name, color: '#6B7BD6', avatar: { emoji: '🌙' }, status: 'idle', needsYou: false, crewNeedsYou: 0, crewCount: 0, unread: false, lastActivityAt });
const captains = [captain('halcyon', 'Halcyon', 20), captain('bramble', 'Bramble', 10)];

const { setConfig } = await import('./config');
const { addFavorite } = await import('./favorites');
const { getUI } = await import('./store');
const { getTabsState } = await import('./Tabs');
const { activeRoute } = await import('./tabsModel');
const { handleNav, openAgents } = await import('./actions');
const { App } = await import('./App');

let root: Root;
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 150))));
const favorite = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.nav.favs .ni')].find((b) => b.textContent?.includes(name))!;
const sideItem = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.side .nav:not(.favs) .ni')].find((b) => b.textContent?.trim() === name)!;
const shown = () => ({ page: getUI().page, chat: getUI().chat, tab: activeRoute(getTabsState()).kind });
const click = async (button: HTMLButtonElement) => {
  await act(async () => button.click());
  await settle();
};
/** The Mac notification for a Slack message, clicked: main sends the window this nav event. */
const slackNotificationClicked = async () => {
  await act(async () => handleNav({ type: 'openInbox', id: 'slack:C0FAKE:1764600000.000100' }));
  await settle();
};

beforeAll(async () => {
  setConfig({ convexUrl: 'http://127.0.0.1:3210', theme: 'light', accounts: { list: [], active: null } } as never);
  backend.data.set('agents:captains', captains);
  backend.data.set('agents:list', []);
  backend.data.set('capyChats:list', []);
  for (const c of captains) backend.views.set(c.id, { captain: c, messages: [], needs: [], crew: [], waitingOn: [] });
  addFavorite('capy:halcyon');
  addFavorite('capy:bramble');
  await act(async () => {
    root = createRoot(document.body.appendChild(document.createElement('div')));
    root.render(createElement(App));
  });
  await settle();
});
afterAll(() => act(() => root.unmount()));

describe('a page a notification opens', () => {
  it('lets the favorite you were reading open again from Inbox', async () => {
    await click(favorite('Halcyon'));
    expect(shown()).toEqual({ page: 'chat', chat: 'capy:halcyon', tab: 'chat' });
    await slackNotificationClicked();
    expect(getUI().page).toBe('inbox');
    expect(favorite('Halcyon').classList.contains('on')).toBe(false);
    await click(favorite('Halcyon'));
    expect(shown()).toEqual({ page: 'chat', chat: 'capy:halcyon', tab: 'chat' });
    expect(favorite('Halcyon').classList.contains('on')).toBe(true);
  });

  it('turns the tab you were on into Inbox, so the tab strip says what the window shows', async () => {
    await click(favorite('Bramble'));
    await slackNotificationClicked();
    expect(shown()).toMatchObject({ page: 'inbox', tab: 'inbox' });
  });

  // Inbox and Agents are hidden from the UI for now; re-enable with them.
  it.skip('lets Agents in the sidebar open again from Inbox', async () => {
    await act(async () => openAgents());
    await settle();
    expect(shown()).toMatchObject({ page: 'agents', tab: 'agents' });
    await slackNotificationClicked();
    expect(getUI().page).toBe('inbox');
    await click(sideItem('Agents'));
    expect(shown()).toMatchObject({ page: 'agents', tab: 'agents' });
  });
});
