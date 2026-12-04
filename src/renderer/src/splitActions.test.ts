import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const saved = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
    removeItem: (k: string) => void saved.delete(k),
  } as Storage;
});

import { openInSplit, toggleSplit } from './splitActions';
import { getSplit, setSplit, setSplitBeta } from './splitBridge';
import { tabsStore } from './tabsStore';

beforeEach(() => {
  setSplit(null);
  setSplitBeta(false);
  while (tabsStore.getState().tabs.length > 1) tabsStore.close();
  tabsStore.open({ kind: 'tasks' });
  tabsStore.open({ kind: 'resources' });
});

describe('split actions', () => {
  it('toggles a two-pane split from a single tab by duplicating it, then exits on second toggle', () => {
    expect(tabsStore.getState().tabs).toHaveLength(1);
    toggleSplit();
    expect(tabsStore.getState().tabs.map((t) => t.kind)).toEqual(['resources', 'resources']);
    expect(getSplit()).toEqual({ a: 'resources', b: 'resources~2', axis: 'row', ratio: 0.5 });

    toggleSplit();
    expect(getSplit()).toBeNull();
  });

  it('opens a second PDF or resource item in the opposite split pane while keeping the first pane view', () => {
    tabsStore.setView({ resourceFolder: 'build', resourceView: { kind: 'file', id: 'pdf-1' } });
    openInSplit({ kind: 'resources' }, { resourceFolder: 'learn', resourceView: { kind: 'file', id: 'pdf-2' } });

    const split = getSplit();
    expect(split).toEqual({ a: 'resources', b: 'resources~2', axis: 'row', ratio: 0.5 });
    expect(tabsStore.getView('resources')?.resourceView).toEqual({ kind: 'file', id: 'pdf-1' });
    expect(tabsStore.getView('resources~2')?.resourceView).toEqual({ kind: 'file', id: 'pdf-2' });
    expect(tabsStore.takeView()?.resourceView).toEqual({ kind: 'file', id: 'pdf-2' });
  });

  it('opens a second document in the opposite split pane without replacing the first document', () => {
    tabsStore.open({ kind: 'document', id: 'doc-1' });
    openInSplit({ kind: 'document', id: 'doc-2' });
    expect(getSplit()).toEqual({ a: 'document:doc-1', b: 'document:doc-2', axis: 'row', ratio: 0.5 });
    expect(tabsStore.getState().active).toBe('document:doc-2');

    // Opening a third document from the right pane replaces the left pane so the right pane stays put.
    openInSplit({ kind: 'document', id: 'doc-3' });
    expect(getSplit()).toEqual({ a: 'document:doc-3', b: 'document:doc-2', axis: 'row', ratio: 0.5 });
  });
});
