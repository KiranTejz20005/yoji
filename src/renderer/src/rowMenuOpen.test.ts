// @vitest-environment jsdom
// The Mac's row menu opens three ways on an Agents row: a right-click, a two-finger click (the same contextmenu event),
// and the ··· button that shows on hover, which opens it under itself without picking the row. Rename turns the title
// into a field that saves on Return and keeps the old name on Esc.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Captain } from '../../shared/captains';
import { ChatRow } from './AgentsBeta';
import { CaptainRow } from './Captains';

const captain = { id: 'cap1', name: 'Halcyon', color: '#7c5cff', avatar: { emoji: '🦫' }, status: 'idle', needsYou: false, crewNeedsYou: 0, crewCount: 0, lastActivityAt: 1, unread: false } as unknown as Captain;
let host: HTMLDivElement, root: Root, onMenu: ReturnType<typeof vi.fn>, onPick: ReturnType<typeof vi.fn>;
const base = () => ({ on: false, tab: false, menu: false, now: 2, onPick, onMenu });
const chat = (more: object = {}) => createElement(ChatRow, { ...base(), id: 'plain:p1', title: 'Snow shovels', at: 1, unread: false, source: 'model', ...more });

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  onMenu = vi.fn();
  onPick = vi.fn();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('opening an Agents row’s menu', () => {
  it('opens on a right-click or a two-finger click at the pointer, without picking the row', () => {
    act(() => root.render(chat()));
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 60 });
    act(() => void host.querySelector('.ag-row')!.dispatchEvent(e));
    expect(e.defaultPrevented).toBe(true);
    expect(onMenu).toHaveBeenCalledWith(40, 60, expect.any(Number));
    expect(onPick).not.toHaveBeenCalled();
  });

  it('opens from the ··· button, under the button, on a chat and on a Captain', () => {
    for (const el of [chat(), createElement(CaptainRow, { ...base(), c: captain })]) {
      onMenu.mockClear();
      act(() => root.render(el));
      const more = host.querySelector<HTMLButtonElement>('.ag-more')!;
      more.getBoundingClientRect = () => ({ left: 200, right: 222, top: 10, bottom: 30, width: 22, height: 20, x: 200, y: 10, toJSON: () => ({}) });
      expect(more.getAttribute('aria-label')).toBe('More');
      act(() => more.click());
      expect(onMenu).toHaveBeenCalledWith(200, 34, expect.any(Number));
      expect(onPick).not.toHaveBeenCalled();
    }
  });
});

describe('renaming a chat in its row', () => {
  const field = () => host.querySelector<HTMLInputElement>('input.ag-rename')!;
  const key = (k: string) => act(() => void field().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));

  it('saves the name typed on Return', () => {
    const rename = vi.fn();
    act(() => root.render(chat({ rename })));
    field().value = 'Wet snow shovels';
    key('Enter');
    expect(rename).toHaveBeenCalledWith('Wet snow shovels');
    expect(onPick).not.toHaveBeenCalled();
  });

  it('keeps the old name on Esc, and asks only once', () => {
    const rename = vi.fn();
    act(() => root.render(chat({ rename })));
    key('Escape');
    act(() => field().blur());
    expect(rename.mock.calls).toEqual([[null]]);
  });
});
