// Actions that open or toggle a two-pane split directly from the tab strip, Resources, Files, or Documents.
import { useSyncExternalStore } from 'react';
import { getSplit, setSplit, setSplitBeta, subscribeSplit, useSplit, useSplitBeta } from './splitBridge';
import { splitRoom, splitShown, unsplit, type SplitAxis } from './splitModel';
import { routeKey, type TabRoute, type TabView } from './tabsModel';
import { tabsStore } from './tabsStore';

function currentRoom(): Record<SplitAxis, boolean> {
  const el = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.panel .views');
  return el && el.clientWidth > 0 && el.clientHeight > 0 ? splitRoom(el.clientWidth, el.clientHeight) : { row: true, column: true };
}

function splitAxis(): SplitAxis {
  const room = currentRoom();
  return !room.row && room.column ? 'column' : 'row';
}

function splitIsShown(): boolean {
  const s = getSplit(), tabs = tabsStore.getState(), keys = tabs.tabs.map(routeKey);
  return splitShown(s, tabs.active, keys, currentRoom());
}

/** True when Split view is enabled and two panes are currently shown side-by-side or stacked. */
export function useSplitShown(): boolean {
  const beta = useSplitBeta(), split = useSplit();
  const tabs = useSyncExternalStore(tabsStore.subscribe, tabsStore.getState);
  return beta && splitShown(split, tabs.active, tabs.tabs.map(routeKey), currentRoom());
}

/** Toggles a two-pane split from the tab bar: exits an active split, pairs with a neighbouring tab, or duplicates the only tab. */
export function toggleSplit(): void {
  const state = tabsStore.getState(), cur = getSplit();
  if (splitIsShown() && cur) {
    const next = unsplit(cur, state.active);
    setSplit(next.split);
    tabsStore.select(next.active);
    return;
  }
  setSplitBeta(true);
  const axis = splitAxis();
  if (state.tabs.length >= 2) {
    const at = state.tabs.findIndex((t) => routeKey(t) === state.active);
    const partnerIndex = at + 1 < state.tabs.length ? at + 1 : at - 1;
    const partnerKey = routeKey(state.tabs[partnerIndex]);
    const first = at < partnerIndex;
    setSplit({ a: first ? state.active : partnerKey, b: first ? partnerKey : state.active, axis, ratio: 0.5 });
    return;
  }
  const prev = state.active;
  tabsStore.duplicate();
  const dup = tabsStore.getState().active;
  if (dup !== prev) setSplit({ a: prev, b: dup, axis, ratio: 0.5 });
}

/** Opens `route` (optionally seeded with a per-tab view patch) in the opposite split pane, enabling Split view if needed. */
export function openInSplit(route: TabRoute, patch?: TabView): void {
  const state = tabsStore.getState(), currentKey = state.active, cur = getSplit();
  const wasShown = splitIsShown();
  const axis: SplitAxis = wasShown && cur ? cur.axis : splitAxis();
  const ratio = wasShown && cur ? cur.ratio : 0.5;
  const base = tabsStore.getView(currentKey) ?? {};
  const initialView: TabView = { ...base, filesTab: false, fileOpen: null, resourceFolder: null, resourceView: null, ...patch };

  setSplitBeta(true);
  let nextKey: string;
  const existing = !patch && route.kind === 'document' ? state.tabs.find((t) => routeKey(t) === routeKey(route)) : undefined;
  if (existing && routeKey(existing) !== currentKey) {
    nextKey = routeKey(existing);
    tabsStore.select(nextKey);
  } else {
    tabsStore.newTab(route, initialView);
    nextKey = tabsStore.getState().active;
  }
  const putFirst = wasShown && cur && currentKey === cur.b;
  setSplit({ a: putFirst ? nextKey : currentKey, b: putFirst ? currentKey : nextKey, axis, ratio });
}

export { subscribeSplit };
